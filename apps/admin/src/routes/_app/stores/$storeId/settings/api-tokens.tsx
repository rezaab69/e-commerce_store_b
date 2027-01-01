import { API_TOKENS_MAX } from '@sb/contracts';
import { systemClock } from '@sb/core';
import { Badge, Banner, Button, EmptyState, LoadingState, Skeleton, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { KeyRoundIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type ApiToken, apiTokensQuery } from '../../../../../api.ts';
import {
  type MadeToken,
  RotateDialog,
  SecretDialog,
  TokenDialog,
} from '../../../../../api-tokens/token-dialogs.tsx';
import { UsageDialog } from '../../../../../api-tokens/usage-dialog.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import { ListFailed } from '../../../../../lists/list-failed.tsx';
import { PlanLink } from '../../../../../plan/usage.tsx';
import {
  DeleteDialog,
  type Deletion,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreFormatters } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings → API tokens (API-004; P8-WP1): what the store's own programs send. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/api-tokens')({
  component: ApiTokensPage,
});

function ApiTokensPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="apps:manage">
      <ApiTokens />
    </RequirePermission>
  );
}

/** The dialog that is open, and the token it is about. */
type Asked =
  | { readonly dialog: 'create' }
  | { readonly dialog: 'edit' | 'rotate' | 'usage'; readonly token: ApiToken }
  | { readonly dialog: 'secret'; readonly made: MadeToken };

function ApiTokens(): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const query = apiTokensQuery(api, store.id);
  const tokens = useQuery(query);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const included = store.entitlements['api.access'];
  const refresh = () => queryClient.invalidateQueries({ queryKey: query.queryKey });
  const close = () => {
    setAsked(null);
  };
  const saved = (made: MadeToken | null) => {
    if (made === null) toast({ title: t('saved'), tone: 'success' });
    setAsked(made === null ? null : { dialog: 'secret', made });
    void refresh();
  };
  const revoke = useMutation({
    mutationFn: (one: Deletion) => one.run(),
    meta: { failures: 'local' },
    onSuccess: () => {
      toast({ title: t('revoked'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('revokeFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: async () => {
      setDeletion(null);
      await refresh();
    },
  });
  const full = (tokens.data?.data.length ?? 0) >= API_TOKENS_MAX;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader
        storeId={store.id}
        title={t('title')}
        description={t('description')}
        actions={
          included ? (
            <Button
              disabled={tokens.data === undefined || full}
              onClick={() => {
                setAsked({ dialog: 'create' });
              }}
            >
              {t('create')}
            </Button>
          ) : null
        }
      />
      {included ? null : (
        <Banner
          title={t('notInPlanTitle')}
          description={t('notInPlanDescription')}
          action={<PlanLink store={store} />}
        />
      )}
      {full ? <Banner tone="warning" title={t('full', { max: API_TOKENS_MAX })} /> : null}
      {tokens.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : tokens.isError ? (
        <ListFailed error={tokens.error} retry={() => void tokens.refetch()} />
      ) : tokens.data.data.length === 0 ? (
        <EmptyState
          icon={<KeyRoundIcon />}
          title={t('emptyTitle')}
          description={t('emptyDescription')}
        />
      ) : (
        <ul aria-label={t('title')} className="flex flex-col gap-3">
          {tokens.data.data.map((token) => (
            <TokenCard
              key={token.id}
              token={token}
              onAsk={(dialog) => {
                setAsked({ dialog, token });
              }}
              onRevoke={() => {
                setDeletion({
                  title: t('revokeTitle', { name: token.name }),
                  description: t('revokeDescription'),
                  run: () =>
                    api.revokeApiToken({ params: { storeId: store.id, apiTokenId: token.id } }),
                });
              }}
            />
          ))}
        </ul>
      )}
      {asked?.dialog === 'create' || asked?.dialog === 'edit' ? (
        <TokenDialog
          api={api}
          store={store}
          token={asked.dialog === 'edit' ? asked.token : null}
          onSaved={saved}
          onClose={close}
        />
      ) : null}
      {asked?.dialog === 'rotate' ? (
        <RotateDialog
          api={api}
          store={store}
          token={asked.token}
          onRotated={saved}
          onClose={close}
        />
      ) : null}
      {asked?.dialog === 'usage' ? (
        <UsageDialog api={api} store={store} token={asked.token} onClose={close} />
      ) : null}
      {asked?.dialog === 'secret' ? <SecretDialog made={asked.made} onClose={close} /> : null}
      <DeleteDialog
        deletion={deletion}
        pending={revoke.isPending}
        confirmLabel={t('revoke')}
        cancelLabel={t('cancel')}
        onConfirm={(one) => {
          revoke.mutate(one);
        }}
        onClose={() => {
          setDeletion(null);
        }}
      />
    </div>
  );
}

function TokenCard({
  token,
  onAsk,
  onRevoke,
}: {
  readonly token: ApiToken;
  readonly onAsk: (dialog: 'edit' | 'rotate' | 'usage') => void;
  readonly onRevoke: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const format = useStoreFormatters();
  const [now] = useState(() => systemClock.now());
  const { name, hint, permissions, createdAt, createdBy, lastUsedAt, expiresAt } = token;
  const when = (value: string) => format.dateTime(new Date(value), 'short');
  const expired = expiresAt !== null && new Date(expiresAt) <= now;
  const facts = [
    createdBy === null
      ? t('created', { when: when(createdAt) })
      : t('createdBy', { when: when(createdAt), name: createdBy.name }),
    lastUsedAt === null ? t('neverUsed') : t('lastUsed', { when: when(lastUsedAt) }),
    ...(expiresAt === null || expired ? [] : [t('expires', { when: when(expiresAt) })]),
    ...(token.previousSecretExpiresAt === null
      ? []
      : [t('previousWorks', { when: when(token.previousSecretExpiresAt) })]),
  ];
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4">
      <div className="flex flex-col gap-1 text-sm">
        <h2 className="font-medium break-words">
          {name} <bdi className="font-mono text-xs font-normal text-fg-muted">{`sbt_…${hint}`}</bdi>
          {expired ? (
            <Badge tone="danger" className="ms-2">
              {t('expired')}
            </Badge>
          ) : null}
        </h2>
        <span className="text-fg-muted">{t('mayDo', { count: permissions.length })}</span>
        {facts.map((fact) => (
          <span key={fact} className="text-fg-muted">
            {fact}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('usageOf', { name })}
          onClick={() => {
            onAsk('usage');
          }}
        >
          {t('usage')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('editNamed', { name })}
          onClick={() => {
            onAsk('edit');
          }}
        >
          {t('edit')}
        </Button>
        {expired ? null : (
          <Button
            size="sm"
            variant="secondary"
            aria-label={t('rotateNamed', { name })}
            onClick={() => {
              onAsk('rotate');
            }}
          >
            {t('rotate')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('revokeNamed', { name })}
          onClick={onRevoke}
        >
          {t('revoke')}
        </Button>
      </div>
    </li>
  );
}
