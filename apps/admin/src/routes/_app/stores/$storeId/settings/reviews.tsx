import { REVIEW_REQUEST_DAYS_MAX } from '@sb/contracts';
import { CheckboxField, LoadingState, SelectField, Skeleton, TextField } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type Answer, reviewSettingsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { useDescribeError } from '../../../../../errors.ts';
import { SettingsForm } from '../../../../../settings/settings-form.tsx';
import { LoadFailed, SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Reviews (CAT-011; P6.8.2). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/reviews')({
  component: ReviewSettingsPage,
});

type Settings = Answer<'getReviewSettings'>;

const MODERATIONS = ['all', 'suspicious'] as const satisfies readonly Settings['moderation'][];
const FIELDS = ['requestAfterDays'] as const;

const valuesOf = ({ requestEmails, requestAfterDays, moderation }: Settings) => ({
  requestEmails,
  requestAfterDays: String(requestAfterDays),
  moderation,
});

function ReviewSettingsPage(): JSX.Element {
  const t = useTranslations('admin.settings.reviews');
  const tForm = useTranslations('admin.settings.form');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const query = reviewSettingsQuery(api, store.id);
  const settings = useQuery(query);
  const describeError = useDescribeError('admin.settings.reviews.errors');
  return (
    <RequirePermission store={store} permission="settings:read">
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
        <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
        {settings.isPending ? (
          <LoadingState label={tForm('loading')}>
            <Skeleton className="h-64 w-full" />
          </LoadingState>
        ) : settings.isError ? (
          <LoadFailed
            title={tForm('loadFailed')}
            retryLabel={tForm('retry')}
            error={settings.error}
            retry={() => void settings.refetch()}
          />
        ) : (
          <SettingsForm
            id="review-settings"
            store={store}
            settings={settings.data}
            queryKey={query.queryKey}
            valuesOf={valuesOf}
            save={({ requestAfterDays, ...body }, expectedVersion) =>
              api.updateReviewSettings({
                params: { storeId: store.id },
                // What is no number is refused, and said at the field.
                body: { ...body, requestAfterDays: Number(requestAfterDays) },
                expectedVersion,
              })
            }
            fields={FIELDS}
            describeError={describeError}
          >
            <Section title={t('showing')}>
              <SelectField
                name="moderation"
                label={t('fields.moderation')}
                description={t('moderationHelp')}
                options={MODERATIONS.map((value) => ({ value, label: t(`moderations.${value}`) }))}
              />
              <p className="text-sm">
                <Link
                  to="/stores/$storeId/reviews"
                  params={{ storeId: store.id }}
                  className="underline"
                >
                  {t('viewReviews')}
                </Link>
              </p>
            </Section>
            <Section title={t('asking')}>
              <CheckboxField
                name="requestEmails"
                label={t('fields.requestEmails')}
                description={t('requestHelp')}
              />
              <TextField
                name="requestAfterDays"
                type="number"
                min={1}
                max={REVIEW_REQUEST_DAYS_MAX}
                label={t('fields.requestAfterDays')}
                description={t('daysHelp')}
              />
            </Section>
          </SettingsForm>
        )}
      </div>
    </RequirePermission>
  );
}
