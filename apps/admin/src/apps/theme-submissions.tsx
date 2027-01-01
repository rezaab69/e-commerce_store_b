// The themes a partner sent for review (P8.4.4; ADR-028), and what the review says. They are sent
// with the command-line tool, from a development store.
import { Badge, type BadgeTone } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { useAccountFormatters } from '../account/use-account-formatters.ts';
import { type AdminApi, type Answer, themeSubmissionsQuery } from '../api.ts';

const TONES: Readonly<Record<Answer<'listThemeSubmissions'>['data'][number]['status'], BadgeTone>> =
  {
    waiting: 'neutral',
    reviewing: 'accent',
    accepted: 'success',
    returned: 'warning',
    replaced: 'neutral',
  };

export function ThemeSubmissions({
  api,
  organizationId,
}: {
  readonly api: AdminApi;
  readonly organizationId: string;
}): JSX.Element {
  const t = useTranslations('admin.apps.submissions');
  const formatters = useAccountFormatters();
  const headingId = useId();
  const { data, isError } = useQuery(themeSubmissionsQuery(api, organizationId));
  const submissions = data?.data ?? [];
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4"
    >
      <h2 id={headingId} className="text-base font-semibold">
        {t('title')}
      </h2>
      <p className="text-sm text-fg-muted">
        {t.rich(isError ? 'failed' : 'about', {
          command: (command) => (
            <code dir="ltr" className="font-mono">
              {command}
            </code>
          ),
        })}
      </p>
      {submissions.length === 0 ? null : (
        <ul aria-labelledby={headingId} className="flex flex-col divide-y divide-border">
          {submissions.map(({ id, name, note, status, submittedAt, version }) => (
            <li key={id} className="flex flex-col gap-1 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t('version', { name, version })}</span>
                <Badge tone={TONES[status]}>{t(`statuses.${status}`)}</Badge>
                <span className="text-fg-muted">
                  {formatters.date(new Date(submittedAt), 'long')}
                </span>
              </div>
              {note === null ? null : (
                <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
                  {note}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
