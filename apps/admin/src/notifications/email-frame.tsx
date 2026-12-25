// An email as its reader gets it, in a frame without scripts or an origin (security §6.1).
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { Answer } from '../api.ts';

export function EmailFrame({
  preview,
}: {
  readonly preview: Answer<'previewNotification'>;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications.previewDialog');
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {[
          ['from', preview.from] as const,
          ['replyTo', preview.replyTo] as const,
          ['subject', preview.subject] as const,
        ].map(([label, value]) =>
          value === '' ? null : (
            <div key={label} className="contents">
              <dt className="text-fg-muted">{t(label)}</dt>
              <dd className="break-words" dir="auto">
                {value}
              </dd>
            </div>
          ),
        )}
      </dl>
      <iframe
        title={t('frame')}
        sandbox=""
        srcDoc={preview.html}
        className="h-[60dvh] w-full rounded-md border border-border bg-white"
      />
    </>
  );
}
