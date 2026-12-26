// `contact_form.submitted` → an email to the store (CNT-006), logged and queued in the event's unit of
// work and sent by a job of its own.
import { contactFormSubmitted, type EventEnvelope } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { AnnounceContact } from '../application/announcing.ts';

export class ContactMessagesSubscriber implements EventSubscriber {
  readonly name = 'notifications.contact_messages';
  readonly events = [contactFormSubmitted];
  readonly #announce: AnnounceContact;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(announce: AnnounceContact, units: Pick<UnitOfWork, 'context'>) {
    this.#announce = announce;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { formSubmissionId } = contactFormSubmitted.data.parse(event.data);
    const id = decodeTypeId(ID_PREFIXES.formSubmission, formSubmissionId);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!id.ok) throw new UnrecoverableError(`${formSubmissionId} is no message`);
    await this.#announce.execute(this.#units.context.storeId, id.value);
  }
}
