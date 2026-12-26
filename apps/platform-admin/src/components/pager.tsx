import { Button } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

/** To the next page of a list, and back to its first. The cursor is in the address. */
export function Pager({
  cursor,
  next,
  onCursor,
}: {
  readonly cursor: string | undefined;
  readonly next: string | null;
  readonly onCursor: (cursor: string | undefined) => void;
}): JSX.Element | null {
  const t = useTranslations('pager');
  if (cursor === undefined && next === null) return null;
  return (
    <nav aria-label={t('label')} className="flex gap-2">
      <Button
        size="sm"
        variant="secondary"
        disabled={cursor === undefined}
        onClick={() => {
          onCursor(undefined);
        }}
      >
        {t('first')}
      </Button>
      <Button
        size="sm"
        variant="secondary"
        disabled={next === null}
        onClick={() => {
          onCursor(next ?? undefined);
        }}
      >
        {t('next')}
      </Button>
    </nav>
  );
}
