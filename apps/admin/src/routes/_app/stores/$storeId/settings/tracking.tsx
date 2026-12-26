import { CONSENT_MODES } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  Input,
  LoadingState,
  SelectField,
  Skeleton,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { type JSX, useId } from 'react';
import { useTranslations } from 'use-intl';

import { type Answer, type MeStore, trackingSettingsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { messageKeyOf, useDescribeError, useDescribeFailure } from '../../../../../errors.ts';
import { SettingsForm } from '../../../../../settings/settings-form.tsx';
import { LoadFailed, SettingsHeader } from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings → Tracking & consent (SFR-011, SFR-012, MKT-002; P6.5.5). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/tracking')({
  component: TrackingPage,
});

const PIXELS = ['googleAnalyticsId', 'metaPixelId', 'tagManagerId'] as const;

type Settings = Answer<'getTrackingSettings'>;

const valuesOf = ({ consent, googleAnalyticsId, metaPixelId, tagManagerId }: Settings) => ({
  consent,
  googleAnalyticsId,
  metaPixelId,
  tagManagerId,
});

function TrackingPage(): JSX.Element {
  const t = useTranslations('admin.settings.tracking');
  const tForm = useTranslations('admin.settings.form');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const query = trackingSettingsQuery(api, store.id);
  const settings = useQuery(query);
  const describeError = useDescribeError('admin.settings.tracking.errors');
  return (
    <RequirePermission store={store} permission="settings:read">
      <div className="flex flex-1 flex-col gap-6">
        <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
        {settings.isPending ? (
          <LoadingState label={tForm('loading')}>
            <Skeleton className="h-64 w-full max-w-3xl" />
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
            id="tracking-settings"
            store={store}
            settings={settings.data}
            queryKey={query.queryKey}
            valuesOf={valuesOf}
            save={(body, expectedVersion) =>
              api.updateTrackingSettings({ params: { storeId: store.id }, body, expectedVersion })
            }
            fields={PIXELS}
            describeError={describeError}
          >
            <Section title={t('consent.title')} description={t('consent.description')}>
              <SelectField
                name="consent"
                label={t('fields.consent')}
                description={t('consent.help')}
                options={CONSENT_MODES.map((mode) => ({
                  value: mode,
                  label: t(`consent.modes.${messageKeyOf(mode)}`),
                }))}
              />
              <p className="text-sm text-fg-muted">
                {t.rich('consent.policy', {
                  link: (words) => (
                    <Link
                      to="/stores/$storeId/settings/policies"
                      params={{ storeId: store.id }}
                      className="underline"
                    >
                      {words}
                    </Link>
                  ),
                })}
              </p>
            </Section>
            <Section title={t('pixels.title')} description={t('pixels.description')}>
              {PIXELS.map((pixel) => (
                <TextField
                  key={pixel}
                  name={pixel}
                  label={t(`fields.${pixel}`)}
                  description={t(`pixels.${pixel}`)}
                  autoComplete="off"
                  spellCheck={false}
                  dir="ltr"
                />
              ))}
            </Section>
          </SettingsForm>
        )}
        <Feeds store={store} />
      </div>
    </RequirePermission>
  );
}

type Feed = Answer<'listProductFeeds'>['data'][number];

/** The product feeds (MKT-002; P6.5.4): turned on at once, as there is nothing else to set. */
function Feeds({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.settings.tracking.feeds');
  const tForm = useTranslations('admin.settings.form');
  const { api, queryClient } = Route.useRouteContext();
  const queryKey = ['stores', store.id, 'product-feeds'] as const;
  const feeds = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.listProductFeeds({ params: { storeId: store.id } }, { signal }),
    // One that was just turned on is made within a minute.
    refetchInterval: ({ state }) =>
      state.data?.data.some(({ enabled, generatedAt }) => enabled && generatedAt === null) === true
        ? 5_000
        : false,
  });
  return (
    <div className="max-w-3xl">
      <Section title={t('title')} description={t('description')}>
        {feeds.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : feeds.isError ? (
          <LoadFailed
            title={t('loadFailed')}
            retryLabel={tForm('retry')}
            error={feeds.error}
            retry={() => void feeds.refetch()}
          />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {feeds.data.data.map((feed) => (
              <FeedRow
                key={feed.channel}
                feed={feed}
                editable={can(store, 'settings:write')}
                turn={async (enabled) => {
                  await api.updateProductFeed({
                    params: { storeId: store.id, channel: feed.channel },
                    body: { enabled },
                  });
                  await queryClient.invalidateQueries({ queryKey });
                }}
              />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function FeedRow({
  feed,
  editable,
  turn,
}: {
  readonly feed: Feed;
  readonly editable: boolean;
  readonly turn: (enabled: boolean) => Promise<void>;
}): JSX.Element {
  const t = useTranslations('admin.settings.tracking.feeds');
  const id = useId();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const formatters = useStoreFormatters();
  const turning = useMutation({
    mutationFn: turn,
    meta: { failures: 'local' },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const { channel, enabled, failedAt, generatedAt, items, skipped, url } = feed;
  return (
    <li className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-medium">{t(`channels.${channel}`)}</h3>
        <Badge tone={enabled ? 'success' : 'neutral'}>{t(enabled ? 'on' : 'off')}</Badge>
        {editable ? (
          <Button
            variant="secondary"
            className="ms-auto"
            disabled={turning.isPending}
            onClick={() => {
              turning.mutate(!enabled);
            }}
          >
            {t(enabled ? 'turnOff' : 'turnOn', { channel: t(`channels.${channel}`) })}
          </Button>
        ) : null}
      </div>
      {enabled ? (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className="text-sm font-medium">
              {t('address')}
            </label>
            <Input
              id={id}
              readOnly
              dir="ltr"
              value={url}
              onFocus={(event) => {
                event.target.select();
              }}
            />
          </div>
          <p className="text-sm text-fg-muted">
            {generatedAt === null
              ? t('soon')
              : t('made', {
                  items,
                  when: formatters.dateTime(new Date(generatedAt)),
                })}{' '}
            {skipped > 0 ? t('skipped', { skipped }) : null}
          </p>
          {failedAt === null ? null : <Banner tone="warning" title={t('notMade')} />}
        </>
      ) : null}
    </li>
  );
}
