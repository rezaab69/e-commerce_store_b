// The contact form's messages (CNT-006): kept for 30 days and emailed to the store by the worker,
// which hears of one through `contact_form.submitted`. In the open unit of work of the store.
import type { Clock, IdGenerator, Uuid } from '@sb/core';

export interface ContactMessage {
  readonly name: string;
  readonly email: string;
  readonly message: string;
}

export interface ContactRepository {
  insert(
    id: Uuid,
    message: ContactMessage & { readonly ipHash: string | null },
    now: Date,
  ): Promise<void>;
  find(id: Uuid): Promise<ContactMessage | null>;
  /** Deletes messages from before `before`; how many. */
  deleteBefore(before: Date): Promise<number>;
}

export interface ContactDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly messages: () => ContactRepository;
  readonly events: { submitted(id: Uuid, now: Date): Promise<void> };
}

/** How long a message is kept (security §9). */
const CONTACT_RETENTION_DAYS = 30;

const DAY_MS = 86_400_000;

/** Exported by `index.ts`: the notifications module reads the message it emails. */
export class ContactMessages {
  readonly #deps: ContactDependencies;

  constructor(deps: ContactDependencies) {
    this.#deps = deps;
  }

  async submit(message: ContactMessage, ipHash: string | null): Promise<void> {
    const id = this.#deps.ids.next();
    const now = this.#deps.clock.now();
    await this.#deps.messages().insert(id, { ...message, ipHash }, now);
    await this.#deps.events.submitted(id, now);
  }

  find(id: Uuid): Promise<ContactMessage | null> {
    return this.#deps.messages().find(id);
  }

  deleteOld(): Promise<number> {
    const now = this.#deps.clock.now();
    return this.#deps
      .messages()
      .deleteBefore(new Date(now.getTime() - CONTACT_RETENTION_DAYS * DAY_MS));
  }
}
