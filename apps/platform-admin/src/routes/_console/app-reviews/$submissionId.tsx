import { decideAppReview, takeDownApp } from '@sb/contracts';
import { Button, PageHeader, SelectField, TextareaField } from '@sb/ui';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { ActionDialog } from '../../../components/action-dialog.tsx';
import { Facts, Moment, Panel, State } from '../../../components/facts.tsx';

export const Route = createFileRoute('/_console/app-reviews/$submissionId')({
  component: AppReviewPage,
});

const QUESTIONS = ['needs', 'honest', 'install', 'privacy', 'mislead'] as const;

/** A choice in words: what cannot be undone is not a box one ticks by accident. */
const TakeDown = takeDownApp.body.extend({ stop: z.enum(['no', 'yes']) });

/** An app that a partner wants listed (P8.5.2), beside what the marketplace shows of it. */
function AppReviewPage(): JSX.Element {
  const t = useTranslations('appReviews');
  const { api } = Route.useRouteContext();
  const { submissionId } = Route.useParams();
  const queryClient = useQueryClient();
  const params = { submissionId };
  const { data: review } = useSuspenseQuery({
    queryKey: ['app-review', submissionId],
    queryFn: () => api.getAppReview({ params }),
  });
  const take = useMutation({
    mutationFn: () => api.takeAppReview({ params }),
    onSuccess: () => queryClient.invalidateQueries(),
  });
  const { eventTopics, extensions, listed, name, partner, permissions } = review;
  const isOpen = review.status === 'waiting' || review.status === 'reviewing';
  const added = permissions.filter(
    (permission) => listed !== null && !listed.permissions.includes(permission),
  );
  const listOf = (names: readonly string[]) =>
    names.length === 0 ? t('nothing') : <bdi className="font-mono">{names.join(', ')}</bdi>;
  return (
    <>
      <PageHeader
        title={name}
        actions={
          isOpen ? (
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
                schema={decideAppReview.body}
                defaults={{ outcome: 'returned', note: '' }}
                run={(body) => api.decideAppReview({ params, body })}
              >
                <SelectField
                  name="outcome"
                  label={t('outcome')}
                  options={(['returned', 'accepted'] as const).map((value) => ({
                    value,
                    label: t(`outcomes.${value}`),
                  }))}
                />
                <Note />
              </ActionDialog>
            </>
          ) : review.status === 'accepted' ? (
            <ActionDialog
              label={t('takeDown')}
              title={t('takeDownTitle', { name })}
              description={t('takeDownHelp')}
              tone="danger"
              schema={TakeDown}
              defaults={{ note: '', stop: 'no' }}
              run={({ note, stop }) =>
                api.takeDownApp({ params, body: { note, stop: stop === 'yes' } })
              }
            >
              <SelectField
                name="stop"
                label={t('stop')}
                options={(['no', 'yes'] as const).map((value) => ({
                  value,
                  label: t(`stops.${value}`),
                }))}
              />
              <Note />
            </ActionDialog>
          ) : null
        }
      />
      <Panel title={t('about')}>
        <Facts
          facts={[
            [t('status'), <State key="status" value={review.status} />],
            [t('category'), review.category],
            [t('partner'), partner.name],
            [t('contactEmail'), partner.contactEmail],
            [t('websiteUrl'), partner.websiteUrl],
            [t('supportEmail'), review.supportEmail],
            [t('installUrl'), review.installUrl],
            [t('privacyUrl'), review.privacyUrl],
            [t('assignedTo'), review.assignedTo],
            [t('submitted'), <Moment key="submitted" at={review.submittedAt} />],
            [t('decided'), <Moment key="decided" at={review.decidedAt} />],
            [t('note'), review.note],
          ]}
        />
      </Panel>
      {isOpen ? (
        <Panel title={t('questions.title')}>
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {QUESTIONS.map((question) => (
              <li key={question}>{t(`questions.${question}`)}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title={t('asks')}>
        <Facts
          facts={[
            [t('permissions'), listOf(permissions)],
            ...(added.length === 0 ? [] : [[t('newPermissions'), listOf(added)] as const]),
            [t('events'), listOf(eventTopics)],
            [
              t('extensions'),
              listOf(
                extensions.map(
                  ({ consent, handle, kind, url }) => `${kind} ${handle} ${url} (${consent})`,
                ),
              ),
            ],
          ]}
        />
      </Panel>
      <Panel title={t('text')}>
        <Listing tagline={review.tagline} description={review.description} />
      </Panel>
      {listed === null ? null : (
        <Panel title={t('listedNow')}>
          <Listing tagline={listed.tagline} description={listed.description} />
        </Panel>
      )}
    </>
  );
}

function Note(): JSX.Element {
  const t = useTranslations('appReviews');
  return (
    <TextareaField name="note" label={t('note')} description={t('noteHelp')} rows={6} required />
  );
}

/** The partner's words, as text. */
function Listing({
  description,
  tagline,
}: {
  readonly description: string;
  readonly tagline: string;
}): JSX.Element {
  return (
    <>
      <p dir="auto" className="font-medium">
        {tagline}
      </p>
      <p dir="auto" className="whitespace-pre-line wrap-anywhere">
        {description}
      </p>
    </>
  );
}
