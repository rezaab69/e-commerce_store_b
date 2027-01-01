import { ApiError } from '@sb/api-client';
import {
  Banner,
  Button,
  Label,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '@sb/ui';
import { useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { appConsentQuery, type AuthorizationRequest, meQuery } from '../../../api.ts';
import { ExtensionList } from '../../../apps/app-extensions.tsx';
import { PermissionList } from '../../../api-tokens/permission-picker.tsx';
import { leaveFor } from '../../../components/leave.ts';
import { problemMeta, useDescribeFailure } from '../../../errors.ts';
import { AppShell } from '../../../shell/app-shell.tsx';
import { can } from '../../../shell/navigation.ts';

/** Where an app sends the browser to be let into a store (P8.3.1; RFC 6749 §4.1.1; ADR-027). */
export const Route = createFileRoute('/_app/apps/authorize')({ component: AuthorizePage });

/** As it was sent: the router reads some values as numbers and the like, without changing them. */
function textOf(search: Readonly<Record<string, unknown>>, name: string): string {
  const value = search[name];
  if (value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function AuthorizePage(): JSX.Element {
  const { api } = Route.useRouteContext();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const search: Readonly<Record<string, unknown>> = Route.useSearch();
  const t = useTranslations('admin.apps.consent');
  const stores = me.stores.filter((store) => can(store, 'apps:manage'));
  const [storeId, setStoreId] = useState(stores.length === 1 ? (stores[0]?.id ?? null) : null);
  const selectId = useId();
  const request: AuthorizationRequest = {
    clientId: textOf(search, 'client_id'),
    redirectUri: textOf(search, 'redirect_uri'),
    codeChallenge: textOf(search, 'code_challenge'),
    // Verified boundary: the API answers any other method with a refusal, as it does a wrong client.
    codeChallengeMethod: textOf(search, 'code_challenge_method') as 'S256',
    scope: textOf(search, 'scope'),
    state: textOf(search, 'state'),
  };
  const isCode = textOf(search, 'response_type') === 'code';
  return (
    <AppShell api={api} me={me} store={null}>
      <div className="flex w-full max-w-xl flex-col gap-6 self-center">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{t('title')}</h1>
        {!isCode ? (
          <Banner tone="danger" title={t('brokenTitle')} description={t('brokenDescription')} />
        ) : stores.length === 0 ? (
          <Banner tone="warning" title={t('noStoreTitle')} description={t('noStoreDescription')} />
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={selectId}>{t('store')}</Label>
              <Select value={storeId ?? ''} onValueChange={setStoreId}>
                <SelectTrigger id={selectId}>
                  <SelectValue placeholder={t('chooseStore')} />
                </SelectTrigger>
                <SelectContent>
                  {stores.map(({ id, name }) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {storeId === null ? null : (
              <Consent key={storeId} storeId={storeId} request={request} />
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

/** Why the store and the app do not fit together, where it is about that. */
function refusalOf(
  error: unknown,
): 'notAvailable' | 'unknownApp' | 'brokenDescription' | undefined {
  if (problemMeta(error, 'reason') === 'app_not_available') return 'notAvailable';
  if (!(error instanceof ApiError)) return undefined;
  if (error.status === 404) return 'unknownApp';
  return error.status === 422 || error.status === 400 ? 'brokenDescription' : undefined;
}

function Consent({
  storeId,
  request,
}: {
  readonly storeId: string;
  readonly request: AuthorizationRequest;
}): JSX.Element {
  const t = useTranslations('admin.apps.consent');
  const { api } = Route.useRouteContext();
  const describeFailure = useDescribeFailure();
  const consent = useQuery(appConsentQuery(api, storeId, request));
  const agree = useMutation({
    mutationFn: () => api.authorizeApp({ params: { storeId }, body: request }),
    meta: { failures: 'local' },
    onSuccess: ({ redirectUrl }) => {
      leaveFor(redirectUrl);
    },
  });
  if (consent.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <Skeleton className="h-48 w-full" />
      </LoadingState>
    );
  }
  if (consent.isError) {
    const reason = refusalOf(consent.error);
    return (
      <Banner
        tone="danger"
        title={t('refusedTitle')}
        description={reason === undefined ? describeFailure(consent.error) : t(reason)}
      />
    );
  }
  const { app, extensions, installed, missing, permissions, refusalUrl } = consent.data;
  return (
    <section
      aria-label={app.name}
      className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised shadow-sm p-4 md:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold break-words">{app.name}</h2>
        <p className="text-sm text-fg-muted">
          {t('by', { developer: app.developer })}
          {app.websiteUrl === null ? null : (
            <>
              {' '}
              <a
                href={app.websiteUrl}
                target="_blank"
                rel="noreferrer"
                dir="ltr"
                className="underline underline-offset-2"
              >
                {new URL(app.websiteUrl).host}
              </a>
            </>
          )}
        </p>
      </div>
      <p className="text-sm font-medium">{t(installed === null ? 'asks' : 'asksAgain')}</p>
      <PermissionList permissions={permissions} />
      <ExtensionList extensions={extensions} />
      {missing.length === 0 ? null : (
        <Banner tone="warning" title={t('missingTitle')} description={t('missingDescription')} />
      )}
      {agree.isError ? (
        <Banner tone="danger" title={t('failed')} description={describeFailure(agree.error)} />
      ) : null}
      <p className="text-sm text-fg-muted">
        {t('goesTo', { host: new URL(request.redirectUri).host })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={missing.length > 0 || agree.isPending || agree.isSuccess}
          onClick={() => {
            agree.mutate();
          }}
        >
          {t(installed === null ? 'install' : 'update')}
        </Button>
        <Button
          variant="secondary"
          disabled={agree.isPending || agree.isSuccess}
          onClick={() => {
            leaveFor(refusalUrl);
          }}
        >
          {t('refuse')}
        </Button>
      </div>
    </section>
  );
}
