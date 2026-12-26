// Signing up for the newsletter (CNT-006; CUS-003), in the open unit of work of the store: the consent
// is recorded with its time and source on the customer of that email, who is made when the store has
// none. The answer is the same either way, so that nobody learns who a store's customers are.
import { answerConsent, type ConsentSource } from '../domain/customer.ts';
import { happeningsOf } from '../domain/timeline.ts';
import { newCustomer } from './customers.ts';
import type { CustomerDependencies } from './ports.ts';

/** Records on the customer of the email that they agreed, `at` a time; the first time counts. */
export async function recordConsent(
  deps: CustomerDependencies,
  given: {
    readonly email: string;
    readonly locale: string | null;
    readonly source: ConsentSource;
    readonly at: Date;
  },
): Promise<void> {
  const { email, locale, source, at } = given;
  const now = deps.clock.now();
  const customers = deps.customers();
  const known = await customers.findByEmail(email);
  if (known === null) {
    const fresh = newCustomer(deps.ids.next(), email, 'guest', now);
    const created = { ...fresh, locale, consent: answerConsent(fresh.consent, true, source, at) };
    if (await customers.insert(created)) {
      const happenings = happeningsOf(null, created);
      await deps.events.record('created', created.id, 'shopper', now, happenings);
      return;
    }
    // Created meanwhile, by an order or another sign-up: theirs is the customer now.
    return recordConsent(deps, given);
  }
  const consent = answerConsent(known.consent, true, source, at);
  if (consent === known.consent) return;
  const next = { ...known, consent, version: known.version + 1, updatedAt: now };
  await customers.update(next);
  await deps.events.record('updated', known.id, 'shopper', now, happeningsOf(known, next));
}

export class NewsletterSignUp {
  readonly #deps: CustomerDependencies;

  constructor(deps: CustomerDependencies) {
    this.#deps = deps;
  }

  execute(email: string, locale: string): Promise<void> {
    const at = this.#deps.clock.now();
    return recordConsent(this.#deps, { email, locale, source: 'newsletter', at });
  }
}
