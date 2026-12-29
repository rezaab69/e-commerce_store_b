import { decideThemeReview } from '@sb/contracts';
import { Badge, Button, PageHeader, SelectField, TextareaField } from '@sb/ui';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { Answer } from '../../../api.ts';
import { ActionDialog } from '../../../components/action-dialog.tsx';
import { Facts, Moment, Panel, State } from '../../../components/facts.tsx';

export const Route = createFileRoute('/_console/theme-reviews/$submissionId')({
  component: ThemeReviewPage,
});

/** What the check cannot see (ADR-028): the reviewer looks for it. */
const QUESTIONS = ['data', 'misleading', 'load', 'access', 'rights'] as const;

/** The document that `pnpm themes:import` reads. */
function download({ files, slug, version }: Answer<'getThemeReview'>): void {
  const submission = {
    format: 1,
    files: Object.fromEntries(files.map(({ path, text }) => [path, text])),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(submission)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}-${version}.sbtheme.json`;
  link.click();
  URL.revokeObjectURL(url);
}

function ThemeReviewPage(): JSX.Element {
  const t = useTranslations('themeReviews');
  const { api } = Route.useRouteContext();
  const { submissionId } = Route.useParams();
  const queryClient = useQueryClient();
  const params = { submissionId };
  const { data: review } = useSuspenseQuery({
    queryKey: ['theme-review', submissionId],
    queryFn: () => api.getThemeReview({ params }),
  });
  const take = useMutation({
    mutationFn: () => api.takeThemeReview({ params }),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const { files, partner, previousVersion, removedFiles } = review;
  const isOpen = review.status === 'waiting' || review.status === 'reviewing';
  // What changed is read first.
  const ordered = [
    ...files.filter(({ change }) => change !== 'same'),
    ...files.filter(({ change }) => change === 'same'),
  ];
  return (
    <>
      <PageHeader
        title={t('reviewTitle', { name: review.name, version: review.version })}
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                download(review);
              }}
            >
              {t('download')}
            </Button>
            {isOpen ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={take.isPending}
                  onClick={() => {
                    take.mutate();
                  }}
                >
                  {t('take')}
                </Button>
                <ActionDialog
                  label={t('decide')}
                  title={t('decide')}
                  description={t('decideHelp')}
                  variant="primary"
                  schema={decideThemeReview.body}
                  defaults={{ outcome: 'returned', note: '' }}
                  run={(body) => api.decideThemeReview({ params, body })}
                >
                  <SelectField
                    name="outcome"
                    label={t('outcome')}
                    options={(['returned', 'accepted'] as const).map((value) => ({
                      value,
                      label: t(`outcomes.${value}`),
                    }))}
                  />
                  <TextareaField
                    name="note"
                    label={t('note')}
                    description={t('noteHelp')}
                    rows={6}
                    required
                  />
                </ActionDialog>
              </>
            ) : null}
          </>
        }
      />
      <Panel title={t('about')}>
        <Facts
          facts={[
            [t('status'), <State key="status" value={review.status} />],
            [t('slug'), review.slug],
            [t('previousVersion'), previousVersion ?? t('firstVersion')],
            [t('partner'), partner.name],
            [t('contactEmail'), partner.contactEmail],
            [t('websiteUrl'), partner.websiteUrl],
            [t('assignedTo'), review.assignedTo],
            [t('submitted'), <Moment key="submitted" at={review.submittedAt} />],
            [t('decided'), <Moment key="decided" at={review.decidedAt} />],
            [t('note'), review.note],
          ]}
        />
      </Panel>
      {isOpen ? (
        <Panel title={t('questions.title')}>
          <p>{t('questions.about')}</p>
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {QUESTIONS.map((question) => (
              <li key={question}>{t(`questions.${question}`)}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title={t('files', { count: files.length })}>
        {removedFiles.length === 0 ? null : (
          <p>{t('removed', { files: removedFiles.join(', ') })}</p>
        )}
        <div className="flex flex-col gap-2">
          {ordered.map(({ change, path, text }) => (
            <details key={path} className="rounded-md border border-border">
              <summary className="cursor-pointer px-3 py-2 text-sm">
                <bdi className="font-mono">{path}</bdi>{' '}
                {change === 'same' ? null : (
                  <Badge tone={change === 'added' ? 'success' : 'warning'}>
                    {t(`changes.${change}`)}
                  </Badge>
                )}
              </summary>
              {/* Text only: nothing of the theme runs here. A long file scrolls by key, too. */}
              <pre
                dir="ltr"
                tabIndex={0}
                aria-label={path}
                className="max-h-[70vh] overflow-auto border-t border-border p-3 text-xs"
              >
                {text}
              </pre>
            </details>
          ))}
        </div>
      </Panel>
    </>
  );
}
