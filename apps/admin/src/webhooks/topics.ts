import { WEBHOOK_TEST_TOPIC, WEBHOOK_TOPICS } from '@sb/contracts';
import type { Messages } from '@sb/i18n';
import { useTranslations } from 'use-intl';

type TopicKey = keyof Messages['admin']['webhooks']['topicNames'];

/** `inventory.level_changed` as `inventoryLevelChanged`, its key in the catalog of texts. */
const keyOf = (topic: string): string =>
  topic.replaceAll(/[._]([a-z])/g, (_, letter: string) => letter.toUpperCase());

const KNOWN: ReadonlySet<string> = new Set(WEBHOOK_TOPICS.map(({ event }) => event.type));

/** What a topic is called; one of a later version of the platform by its own name. */
export function useTopicName(): (topic: string) => string {
  const t = useTranslations('admin.webhooks');
  return (topic) => {
    if (topic === WEBHOOK_TEST_TOPIC) return t('testEvent');
    // Verified boundary: a test holds that every topic of the catalog has a text.
    return KNOWN.has(topic) ? t(`topicNames.${keyOf(topic) as TopicKey}`) : topic;
  };
}
