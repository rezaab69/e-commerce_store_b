import { zodResolver } from '@hookform/resolvers/zod';
import { AddPasskeyRequest } from '@sb/contracts';
import { Badge, Button, Form, TextField, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { accountSecurityQuery, type AdminApi } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { createPasskey, gaveUp, isKnownAlready, offersPasskeys } from './passkey-browser.ts';
import { useAccountFormatters } from './use-account-formatters.ts';

const schema = AddPasskeyRequest.pick({ name: true });

/** The passkeys of the account (P8.7.2): each signs in without the password and without a code. */
export function PasskeysSection({ api }: { readonly api: AdminApi }): JSX.Element | null {
  const t = useTranslations('admin.passkeys');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const formatters = useAccountFormatters();
  const [adding, setAdding] = useState(false);
  const passkeys = useQuery(accountSecurityQuery(api)).data?.passkeys ?? [];
  const remove = useMutation({
    mutationFn: (passkeyId: string) => api.removePasskey({ params: { passkeyId } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account'] });
      toast({ title: t('removed') });
    },
    onError: (error) => {
      toast({ title: t('notRemoved'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (!offersPasskeys() && passkeys.length === 0) return null;
  return (
    <Section title={t('title')} description={t('description')}>
      {passkeys.length === 0 ? null : (
        <ul className="flex flex-col divide-y divide-border">
          {passkeys.map((passkey) => (
            <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="flex flex-col gap-1 text-sm">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                  {passkey.name}
                  {passkey.isSynced ? <Badge>{t('synced')}</Badge> : null}
                </span>
                <span className="text-fg-muted">
                  {passkey.lastUsedAt === null
                    ? t('added', { date: formatters.date(new Date(passkey.createdAt), 'long') })
                    : t('lastUsed', {
                        date: formatters.date(new Date(passkey.lastUsedAt), 'long'),
                      })}
                </span>
              </span>
              <Button
                variant="danger-outline"
                size="sm"
                disabled={remove.isPending}
                aria-label={t('removeNamed', { name: passkey.name })}
                onClick={() => {
                  remove.mutate(passkey.id);
                }}
              >
                {t('remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {offersPasskeys() ? (
        <Button
          variant="secondary"
          className="self-start"
          onClick={() => {
            setAdding(true);
          }}
        >
          {t('add')}
        </Button>
      ) : null}
      {adding ? (
        <AddPasskeyDialog
          api={api}
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
    </Section>
  );
}

function AddPasskeyDialog({
  api,
  onClose,
}: {
  readonly api: AdminApi;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.passkeys');
  const formId = useId();
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.passkeys.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: '' },
  });
  const add = useMutation({
    mutationFn: async ({ name }: z.output<typeof schema>) =>
      api.addPasskey({ body: { name, passkey: await createPasskey(api) } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account'] });
      toast({ title: t('addedNow') });
      onClose();
    },
    onError: (error) => {
      if (gaveUp(error)) return;
      form.setError('root', {
        message: isKnownAlready(error) ? t('knownAlready') : describeFailure(error),
      });
    },
  });
  return (
    <FormDialog
      title={t('addTitle')}
      description={t('addDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={add.isPending}
      saveLabel={t('goOn')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            add.mutate(values);
          })(event)
        }
      >
        <TextField name="name" label={t('name')} description={t('nameHelp')} required />
      </Form>
    </FormDialog>
  );
}
