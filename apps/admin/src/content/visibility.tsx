// Whether shoppers see a page or an article, for lists: now, from a time to come, or not at all.
import { Badge } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { useStoreFormatters } from '../stores/use-store-formatters.ts';

export function Visibility({
  publishedAt,
  now,
}: {
  readonly publishedAt: string | null;
  readonly now: Date;
}): JSX.Element {
  const t = useTranslations('admin.documents.visibilities');
  const formatters = useStoreFormatters();
  if (publishedAt === null) return <Badge>{t('hidden')}</Badge>;
  const at = new Date(publishedAt);
  return at > now ? (
    <Badge tone="warning">{t('scheduled', { date: formatters.dateTime(at) })}</Badge>
  ) : (
    <Badge tone="success">{t('visible')}</Badge>
  );
}
