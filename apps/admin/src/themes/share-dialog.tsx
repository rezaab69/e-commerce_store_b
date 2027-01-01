// Preview links (THM-011; P5.4.5): anyone who has one sees the store in this theme, unpublished
// changes included, until it expires or is revoked. A link is shown once, when it is made: the
// platform keeps only its hash.
import {
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, previewLinksQuery, type ThemeInstance } from '../api.ts';
import { problemMeta, useDescribeFailure } from '../errors.ts';
import { useFormattersOf } from '../stores/use-store-formatters.ts';
import { previewAddress } from './preview-address.ts';

/** How many days a link may be valid. */
const LIFETIMES = [1, 7, 30] as const;

export function ShareDialog({
  api,
  store,
  theme,
  storeUrl,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly theme: Pick<ThemeInstance, 'id' | 'name'>;
  readonly storeUrl: string;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.themes.share');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const formatters = useFormattersOf(api, store.id);
  const lifetimeId = useId();
  const [days, setDays] = useState<(typeof LIFETIMES)[number]>(7);
  const params = { storeId: store.id, themeId: theme.id };
  const query = previewLinksQuery(api, store.id, theme.id);
  const links = useQuery(query);
  const refresh = () => queryClient.invalidateQueries({ queryKey: query.queryKey });
  const create = useMutation({
    mutationFn: () => api.createPreviewLink({ params, body: { expiresInDays: days } }),
    meta: { failures: 'local' },
    onSuccess: refresh,
    onError: (error) => {
      toast({
        title: t('createFailed'),
        description:
          problemMeta(error, 'reason') === 'too_many_links' ? t('tooMany') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  const revoke = useMutation({
    mutationFn: (linkId: string) => api.revokePreviewLink({ params: { ...params, linkId } }),
    onSuccess: async (_, linkId) => {
      if (create.data?.link.id === linkId) create.reset();
      toast({ title: t('revoked'), tone: 'success' });
      await refresh();
    },
  });
  const when = (value: string) => formatters.dateTime(new Date(value), 'short');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('title', { name: theme.name })}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={lifetimeId}>{t('lifetime')}</Label>
            <Select
              value={String(days)}
              onValueChange={(value) => {
                const chosen = LIFETIMES.find((option) => String(option) === value);
                if (chosen !== undefined) setDays(chosen);
              }}
            >
              <SelectTrigger id={lifetimeId} className="min-w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIFETIMES.map((option) => (
                  <SelectItem key={option} value={String(option)}>
                    {t('days', { count: option })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={create.isPending} aria-busy={create.isPending}>
            {t('create')}
          </Button>
        </form>
        {create.data === undefined ? null : (
          <NewLink
            key={create.data.link.id}
            address={previewAddress(storeUrl, '/', create.data.token)}
          />
        )}
        <h3 className="text-sm font-semibold">{t('active')}</h3>
        {links.isError ? (
          <Banner
            tone="danger"
            title={t('failed')}
            description={describeFailure(links.error)}
            action={
              <Button variant="secondary" onClick={() => void links.refetch()}>
                {t('retry')}
              </Button>
            }
          />
        ) : links.data === undefined ? (
          <LoadingState label={t('loading')}>
            <Skeleton className="h-12 w-full" />
          </LoadingState>
        ) : links.data.data.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('none')}</p>
        ) : (
          <ul
            aria-label={t('active')}
            className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface-raised"
          >
            {links.data.data.map(({ id, createdAt, expiresAt }) => (
              <li
                key={id}
                className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm"
              >
                <span>
                  {t('created', { when: when(createdAt) })}
                  <span className="block text-fg-muted">
                    {t('ends', { when: when(expiresAt) })}
                  </span>
                </span>
                <Button
                  variant="danger-outline"
                  disabled={revoke.isPending}
                  aria-label={t('revokeOf', { when: when(createdAt) })}
                  onClick={() => {
                    revoke.mutate(id);
                  }}
                >
                  {t('revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewLink({ address }: { readonly address: string }): JSX.Element {
  const t = useTranslations('admin.themes.share');
  const toast = useToast();
  const id = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t('newLink')}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          ref={fieldRef}
          readOnly
          dir="ltr"
          value={address}
          aria-describedby={`${id}-hint`}
          onFocus={(event) => {
            event.target.select();
          }}
        />
        <Button
          variant="secondary"
          onClick={() => {
            // Where the browser does not let the page copy, the address is selected instead.
            navigator.clipboard.writeText(address).then(
              () => {
                toast({ title: t('copied'), tone: 'success' });
              },
              () => fieldRef.current?.focus(),
            );
          }}
        >
          {t('copy')}
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-sm text-fg-muted">
        {t('once')}
      </p>
    </div>
  );
}
