// Notifications of payment providers (commerce flows §5.3; PAY-005): stored as they came, checked,
// deduplicated by the provider's event identifier, then processed by the worker, which asks the
// provider about the payment instead of believing the notification.
import { type AppError, appError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { NotificationDependencies } from './ports.ts';
import type { PaymentSessions } from './sessions.ts';

/** Raw notifications are kept this long (security §11). */
export const NOTIFICATION_RETENTION_DAYS = 90;

export const NOTIFICATION_PURGE_BATCH = 500;

const DAY_MS = 86_400_000;

const NOT_FOUND = notFoundError('Payment method');
const UNSIGNED = appError('unauthenticated', 'The signature of this notification is wrong.');

export interface IncomingNotification {
  readonly provider: string;
  readonly methodId: Uuid;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: Buffer;
}

export class PaymentNotifications {
  readonly #deps: NotificationDependencies;
  readonly #sessions: Pick<PaymentSessions, 'refreshDisputes' | 'sync'>;

  constructor(
    deps: NotificationDependencies,
    sessions: Pick<PaymentSessions, 'refreshDisputes' | 'sync'>,
  ) {
    this.#deps = deps;
    this.#sessions = sessions;
  }

  /** Stores and checks a notification, and leaves it to the worker. */
  async receive(
    context: StoreContext,
    { provider: name, methodId, headers, body }: IncomingNotification,
  ): Promise<Result<null, AppError>> {
    const { units, vault, clock, ids } = this.#deps;
    const provider = this.#deps.providers.get(name);
    if (provider?.capabilities.notifications !== true) return err(NOT_FOUND);
    const id = ids.next();
    const method = await units.run(context, async () => {
      const found = await this.#deps.methods().find(methodId);
      if (found?.provider !== name) return null;
      await this.#deps.notifications().insert({
        id,
        methodId,
        provider: name,
        // PostgreSQL's text holds no NUL; a signed body with one is refused below in any case.
        payload: body.toString('utf8').replaceAll('\0', '\uFFFD'),
        receivedAt: clock.now(),
      });
      return { mode: found.mode, sealed: await this.#deps.methods().credentials(methodId) };
    });
    if (!method?.sealed) return err(NOT_FOUND);
    const credentials = await vault.open(context.storeId, methodId, method.sealed);
    const event = provider.parseNotification({ mode: method.mode, credentials }, { headers, body });
    return units.run(context, async () => {
      const notifications = this.#deps.notifications();
      if (event === null) {
        await notifications.settle(id, 'rejected', clock.now());
        return err(UNSIGNED);
      }
      // A repeated event is queued again under the first one's name, in case the first never was.
      await this.#deps.work.processNotification(await notifications.verify(id, event));
      return ok(null);
    });
  }

  /** What the worker does with a notification. An error means: again later. */
  async process(
    context: StoreContext,
    id: Uuid,
  ): Promise<Result<'processed' | 'ignored', AppError>> {
    const { units, clock } = this.#deps;
    const session = await units.run(context, async () => {
      const notification = await this.#deps.notifications().find(id);
      if (notification?.status !== 'verified' || notification.providerRef === null) return null;
      return this.#deps.sessions().findByRef(notification.provider, notification.providerRef);
    });
    if (session !== null) {
      const synced = await this.#sessions.sync(context, session.id);
      if (!synced.ok && synced.error.code !== 'payment_failed') return synced;
      const disputes = await this.#sessions.refreshDisputes(context, session.id);
      if (!disputes.ok && disputes.error.code !== 'payment_failed') return disputes;
    }
    const outcome = session === null ? 'ignored' : 'processed';
    await units.run(context, async () => {
      const notification = await this.#deps.notifications().find(id);
      if (notification?.status === 'verified') {
        await this.#deps.notifications().settle(id, outcome, clock.now());
      }
    });
    return ok(outcome);
  }

  /** Deletes a batch past its retention, in the open unit; how many. */
  purge(): Promise<number> {
    const before = new Date(
      this.#deps.clock.now().getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS,
    );
    return this.#deps.notifications().purge(before, NOTIFICATION_PURGE_BATCH);
  }
}
