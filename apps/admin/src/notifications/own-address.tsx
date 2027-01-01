// The merchant's own address for emails to shoppers (NTF-003, P7.8.4): what to create at their
// domain, and what was found there.
import { ApiError } from '@sb/api-client';
import {
  Badge,
  type BadgeTone,
  Banner,
  Button,
  ConfirmDialog,
  Input,
  Label,
  LoadingState,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type Answer, senderAddressQuery } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { DnsRecordList } from '../components/dns-records.tsx';
import { messageKeyOf, useDescribeFailure } from '../errors.ts';
import { useCurrentStore } from '../routes/_app/stores/$storeId/route.tsx';
import { LoadFailed } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';

type Sender = NonNullable<Answer<'getSenderAddress'>['sender']>;

const TONES: Readonly<Record<Sender['status'], BadgeTone>> = {
  pending: 'accent',
  verified: 'success',
  failed: 'danger',
};

/** The same in every language. */
const EXAMPLE_ADDRESS = 'hello@brand.com';
/** While the record is waited for: the page follows what the worker finds. */
const REFRESH_MS = 20_000;

export function OwnAddress(): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const store = useCurrentStore();
  const { api } = useRouteContext({ from: '__root__' });
  const sender = useQuery({
    ...senderAddressQuery(api, store.id),
    refetchInterval: ({ state }) => (state.data?.sender?.status === 'pending' ? REFRESH_MS : false),
  });
  return (
    <Section title={t('ownAddress.title')} description={t('ownAddress.description')}>
      {sender.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-20 w-full" />
        </LoadingState>
      ) : sender.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={sender.error}
          retry={() => void sender.refetch()}
        />
      ) : (
        <Address sender={sender.data.sender} />
      )}
    </Section>
  );
}

function Address({ sender }: { readonly sender: Sender | null }): JSX.Element {
  const t = useTranslations('admin.settings.notifications.ownAddress');
  const tDialog = useTranslations('ui.dialog');
  const store = useCurrentStore();
  const { api } = useRouteContext({ from: '__root__' });
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const editable = can(store, 'settings:write');
  const [removing, setRemoving] = useState(false);
  const params = { storeId: store.id };
  const act = useMutation({
    mutationFn: async (action: 'check' | 'remove') => {
      if (action === 'check') await api.checkSenderAddress({ params });
      else await api.removeSenderAddress({ params });
    },
    meta: { failures: 'local' },
    onSuccess: async (_result, action) => {
      setRemoving(false);
      toast({ title: t(`done.${action}`), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: senderAddressQuery(api, store.id).queryKey });
    },
    onError: (error) => {
      setRemoving(false);
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (sender === null) return editable ? <AddressForm current="" /> : <p>{t('statuses.none')}</p>;
  const { address, advisedRecord, problem, record, status } = sender;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <span dir="ltr" className="font-medium break-all">
          {address}
        </span>
        <Badge tone={TONES[status]}>{t(`conditions.${status}`)}</Badge>
      </div>
      <p className="text-sm">{t(`statuses.${status}`, { address })}</p>
      {problem === null ? null : (
        <Banner
          tone={status === 'pending' ? 'info' : 'warning'}
          title={
            status === 'verified' && problem !== 'dns_unavailable'
              ? t('failingSoon')
              : t(`problems.${messageKeyOf(problem)}`)
          }
        />
      )}
      {status === 'verified' && problem === null ? null : (
        <div className="flex flex-col gap-2 text-sm">
          <p>{t('record')}</p>
          <DnsRecordList records={[{ type: 'TXT', ...record }]} />
        </div>
      )}
      {advisedRecord === null ? null : (
        <div className="flex flex-col gap-2 text-sm">
          <p>{t('advised')}</p>
          <DnsRecordList records={[{ type: 'TXT', ...advisedRecord }]} />
        </div>
      )}
      {editable ? (
        <>
          <div className="flex flex-wrap gap-2">
            {status === 'verified' && problem === null ? null : (
              <Button
                variant="secondary"
                disabled={act.isPending}
                onClick={() => {
                  act.mutate('check');
                }}
              >
                {t('check')}
              </Button>
            )}
            <Button
              variant="danger-ghost"
              onClick={() => {
                setRemoving(true);
              }}
            >
              {t('remove')}
            </Button>
          </div>
          <AddressForm current={address} />
        </>
      ) : null}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('removeTitle', { address })}
        description={t('removeDescription')}
        confirmLabel={t('removeConfirm')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        tone="danger"
        pending={act.isPending}
        onConfirm={() => {
          act.mutate('remove');
        }}
      />
    </div>
  );
}

function AddressForm({ current }: { readonly current: string }): JSX.Element {
  const t = useTranslations('admin.settings.notifications.ownAddress');
  const store = useCurrentStore();
  const { api } = useRouteContext({ from: '__root__' });
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const id = useId();
  const [address, setAddress] = useState(current);
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api.setSenderAddress({ params: { storeId: store.id }, body: { address: address.trim() } }),
    meta: { failures: 'local' },
    onSuccess: (sender) => {
      queryClient.setQueryData(senderAddressQuery(api, store.id).queryKey, { sender });
      toast({ title: t('done.set'), tone: 'success' });
    },
    onError: (error) => {
      const code =
        error instanceof ApiError
          ? error.problem?.errors.find(({ path }) => path === 'address')?.code
          : undefined;
      switch (code) {
        case 'invalid_address':
        case 'mailbox_provider':
        case 'address_not_allowed':
          setProblem(t(`refusals.${messageKeyOf(code)}`));
          return;
        case undefined:
        default:
          setProblem(describeFailure(error));
      }
    },
  });
  return (
    <form
      className="flex flex-col gap-1.5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (address.trim() === '') setProblem(t('refusals.invalidAddress'));
        else save.mutate();
      }}
    >
      <Label htmlFor={id}>{t('address')}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          type="email"
          dir="ltr"
          autoComplete="off"
          className="min-w-48 flex-1"
          placeholder={EXAMPLE_ADDRESS}
          value={address}
          aria-invalid={problem === null ? undefined : true}
          aria-describedby={`${id}-note`}
          onChange={(event) => {
            setAddress(event.target.value);
            setProblem(null);
          }}
        />
        <Button type="submit" disabled={save.isPending || address.trim() === current}>
          {t(current === '' ? 'use' : 'change')}
        </Button>
      </div>
      <p
        id={`${id}-note`}
        aria-live="polite"
        className={problem === null ? 'text-sm text-fg-muted' : 'text-sm text-danger'}
      >
        {problem ?? t('addressHelp')}
      </p>
    </form>
  );
}
