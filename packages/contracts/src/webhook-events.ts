// The events behind the topics of webhooks, for whoever sends or describes them. Apart from
// `webhooks.ts`, so that the admin, which only names topics, does not load the event catalog.
import { EVENT_CATALOG } from './events/catalog.ts';
import type { EventDefinition } from './events/envelope.ts';
import { WEBHOOK_TOPIC_NAMES } from './webhooks.ts';

/** In the order of the topics. */
export const WEBHOOK_EVENTS: readonly EventDefinition[] = WEBHOOK_TOPIC_NAMES.flatMap((topic) =>
  EVENT_CATALOG.filter(({ type }) => type === topic),
);
