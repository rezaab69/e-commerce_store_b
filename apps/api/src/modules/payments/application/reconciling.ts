// Reconciliation from the provider's side (P4.12.3; commerce flows §12). The platform follows every
// payment it knows to be open; this finds the money it does not expect: paid at the provider while
// the payment here is still open, or after it had ended. The first is settled like any payment;
// the second has no cart waiting for it, and goes back to the shopper.
import {
  type AppError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { isEnded, isReturned } from '../domain/session.ts';
import type { PaymentSession, SessionDependencies } from './ports.ts';
import { outcomeOf } from './provider.ts';
import type { PaymentSessions } from './sessions.ts';

/** Money nobody verified has gone back by then; and a store without payments is not asked about. */
const LOOKBACK_MS = 3 * 24 * 3_600_000;

export interface Reconciliation {
  /** Paid, and still waited for: to be settled by the checkout. */
  readonly unsettled: readonly Uuid[];
  /** Paid after the payment had ended, and given back now. */
  readonly returned: number;
  /** What could not be found out or given back now, as codes; to be tried again. */
  readonly failures: readonly string[];
}

type Alert = (message: string, about: { readonly storeId: Uuid; readonly payment: string }) => void;

export class PaymentReconciliation {
  readonly #deps: SessionDependencies;
  readonly #sessions: Pick<PaymentSessions, 'returnLate'>;
  /** Tells the people who run the platform; never anything about the shopper. */
  readonly #alert: Alert;

  constructor(
    deps: SessionDependencies,
    sessions: Pick<PaymentSessions, 'returnLate'>,
    alert: Alert,
  ) {
    this.#deps = deps;
    this.#sessions = sessions;
    this.#alert = alert;
  }

  async run(context: StoreContext): Promise<Reconciliation> {
    const since = new Date(this.#deps.clock.now().getTime() - LOOKBACK_MS);
    const methodIds = await this.#deps.units.run(context, () =>
      this.#deps.sessions().methodsUsedSince(since),
    );
    const unsettled: Uuid[] = [];
    const failures: string[] = [];
    let returned = 0;
    for (const methodId of methodIds) {
      const held = await this.#heldBy(context, methodId);
      if (!held.ok) {
        failures.push(held.error);
        continue;
      }
      for (const { session, isReturned } of held.value) {
        if (!isEnded(session.status)) {
          if (session.status !== 'captured') unsettled.push(session.id);
          continue;
        }
        // Given back before; the bank may take its time.
        if (isReturned) continue;
        this.#alert('A payment was made after it had ended here: it is given back', {
          storeId: context.storeId,
          payment: encodeTypeId(ID_PREFIXES.paymentSession, session.id),
        });
        const back = await this.#sessions.returnLate(context, session.id);
        if (back.ok) returned += 1;
        else failures.push(failureOf(session, back.error));
      }
    }
    return { unsettled, returned, failures };
  }

  /** The platform's payments among those the provider holds for the method's account. */
  async #heldBy(
    context: StoreContext,
    methodId: Uuid,
  ): Promise<
    Result<readonly { readonly session: PaymentSession; readonly isReturned: boolean }[], string>
  > {
    const { health, measures, methods, providers, units, vault } = this.#deps;
    const { method, sealed } = await units.run(context, async () => ({
      method: await methods().find(methodId),
      sealed: await methods().credentials(methodId),
    }));
    const provider = method === null ? undefined : providers.get(method.provider);
    if (method === null || sealed === null || provider === undefined) return ok([]);
    const credentials = await vault.open(context.storeId, methodId, sealed);
    const { mode } = method;
    const held = await provider.held({ mode, credentials });
    const asked = { provider: provider.name, mode };
    const outcome = outcomeOf(held);
    measures.asked(asked, outcome);
    health.report(asked, outcome !== 'unavailable');
    if (!held.ok) {
      // A refusal is the merchant's to mend, such as an account that was closed: no use in asking on.
      return held.error.kind === 'refused' ? ok([]) : err(`${provider.name}: ${held.error.code}`);
    }
    return units.run(context, async () => {
      const found = [];
      for (const ref of held.value) {
        const session = await this.#deps.sessions().findByRef(provider.name, ref);
        // Of the account, but made outside this store.
        if (session?.methodId !== methodId) continue;
        const entries = await this.#deps.ledger().ofSession(session.id);
        found.push({ session, isReturned: isReturned(entries) });
      }
      return ok(found);
    });
  }
}

function failureOf({ id }: PaymentSession, { code }: AppError): string {
  return `${encodeTypeId(ID_PREFIXES.paymentSession, id)}: ${code}`;
}
