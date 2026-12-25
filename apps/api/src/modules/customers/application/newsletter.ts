// Signing up for the newsletter (CNT-006; CUS-003), in the open unit of work of the store: the consent
// is recorded with its time and source on the customer of that email, who is made when the store has
// none. The answer is the same either way, so that nobody learns who a store's customers are.
import { answerConsent } from '../domain/customer.ts';
import { newCustomer } from './customers.ts';
import type { CustomerDependencies } from './ports.ts';

export class NewsletterSignUp {
  readonly #deps: CustomerDependencies;

  constructor(deps: CustomerDependencies) {
    this.#deps = deps;
  }

  async execute(email: string, locale: string): Promise<void> {
    const now = this.#deps.clock.now();
    const customers = this.#deps.customers();
    const known = await customers.findByEmail(email);
    if (known === null) {
      const fresh = newCustomer(this.#deps.ids.next(), email, 'guest', now);
      const created = {
        ...fresh,
        locale,
        consent: answerConsent(fresh.consent, true, 'newsletter', now),
      };
      if (await customers.insert(created)) {
        await this.#deps.events.record('created', created.id, 'shopper', now);
        return;
      }
      // Created meanwhile, by an order or another sign-up: theirs is the customer now.
      return this.execute(email, locale);
    }
    const consent = answerConsent(known.consent, true, 'newsletter', now);
    if (consent === known.consent) return;
    await customers.update({ ...known, consent, version: known.version + 1, updatedAt: now });
    await this.#deps.events.record('updated', known.id, 'shopper', now);
  }
}
