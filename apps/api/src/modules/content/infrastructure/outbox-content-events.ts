// The events of pages, blogs, articles, redirects and the contact form into the outbox of the current
// unit of work, with whoever acted as actor.
import {
  articleChanged,
  blogChanged,
  contactFormSubmitted,
  type EventData,
  type EventDefinition,
  pageCreated,
  pageDeleted,
  pageUpdated,
  redirectsChanged,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { ContactDependencies } from '../application/contact.ts';
import type { ContentEvents } from '../application/pages.ts';
import type { RedirectDependencies } from '../application/redirects.ts';

const PAGE_EVENTS = { created: pageCreated, updated: pageUpdated, deleted: pageDeleted } as const;

function recorder(units: UnitOfWork) {
  return async <D extends EventDefinition>(
    definition: D,
    aggregateId: Uuid,
    data: EventData<D>,
    occurredAt: Date,
  ): Promise<void> => {
    const transaction = units.controlTransaction();
    invariant(transaction !== undefined, 'Content events are recorded in a unit of work');
    const { storeId, actor } = units.context;
    await recordEvent(transaction, definition, {
      aggregateId,
      storeId,
      actor:
        actor.kind === 'user' ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
      occurredAt,
      data,
    });
  };
}

export function outboxContentEvents(units: UnitOfWork): ContentEvents {
  const record = recorder(units);
  return {
    page: (kind, { id, handle }, now) =>
      record(PAGE_EVENTS[kind], id, { pageId: encodeTypeId(ID_PREFIXES.page, id), handle }, now),
    blog: ({ id, handle }, now) =>
      record(blogChanged, id, { blogId: encodeTypeId(ID_PREFIXES.blog, id), handle }, now),
    article: ({ id, blogId, handle }, now) =>
      record(
        articleChanged,
        id,
        {
          articleId: encodeTypeId(ID_PREFIXES.article, id),
          blogId: encodeTypeId(ID_PREFIXES.blog, blogId),
          handle,
        },
        now,
      ),
  };
}

export function outboxRedirectEvents(units: UnitOfWork): RedirectDependencies['events'] {
  const record = recorder(units);
  return {
    changed: (now) => {
      const { storeId } = units.context;
      const id = encodeTypeId(ID_PREFIXES.store, storeId);
      return record(redirectsChanged, storeId, { storeId: id }, now);
    },
  };
}

export function outboxContactEvents(units: UnitOfWork): ContactDependencies['events'] {
  const record = recorder(units);
  return {
    submitted: (id, now) =>
      record(
        contactFormSubmitted,
        id,
        { formSubmissionId: encodeTypeId(ID_PREFIXES.formSubmission, id) },
        now,
      ),
  };
}
