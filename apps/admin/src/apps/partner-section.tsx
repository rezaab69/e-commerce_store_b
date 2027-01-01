// The partner profile (P8.3.4; ADR-027): who merchants let in, and what opens development stores.
import { APP_NAME_MAX, DEVELOPMENT_STORES_MAX } from '@sb/contracts';
import { Button, Form, TextField, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, type Partner, partnerQuery } from '../api.ts';
import { applyFieldIssues, problemMeta, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';

const FIELDS = ['name', 'contactEmail', 'websiteUrl'] as const;

interface PartnerValues {
  readonly name: string;
  readonly contactEmail: string;
  readonly websiteUrl: string;
}

export function PartnerSection({
  api,
  organizationId,
  partner,
  stores,
}: {
  readonly api: AdminApi;
  readonly organizationId: string;
  readonly partner: Partner | null;
  /** The organization's development stores. */
  readonly stores: readonly MeStore[];
}): JSX.Element {
  const t = useTranslations('admin.apps.partner');
  const [editing, setEditing] = useState(false);
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4"
    >
      <h2 id={headingId} className="text-base font-semibold">
        {t('title')}
      </h2>
      {partner === null ? (
        <p className="text-sm text-fg-muted">{t('about', { max: DEVELOPMENT_STORES_MAX })}</p>
      ) : (
        <>
          <p className="text-sm">{t('shownAs', { name: partner.name })}</p>
          <h3 className="text-sm font-medium">{t('stores')}</h3>
          {stores.length === 0 ? (
            <p className="text-sm text-fg-muted">
              {t('noStores', { max: DEVELOPMENT_STORES_MAX })}
            </p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {stores.map((store) => (
                <li key={store.id}>
                  <Link
                    to="/stores/$storeId"
                    params={{ storeId: store.id }}
                    className="underline underline-offset-2"
                  >
                    {store.name}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          onClick={() => {
            setEditing(true);
          }}
        >
          {t(partner === null ? 'become' : 'edit')}
        </Button>
        {partner !== null && stores.length < DEVELOPMENT_STORES_MAX ? (
          <Link
            to="/stores/new"
            search={{ development: organizationId }}
            className="text-sm font-semibold underline underline-offset-2"
          >
            {t('newStore')}
          </Link>
        ) : null}
      </div>
      {editing ? (
        <PartnerDialog
          api={api}
          organizationId={organizationId}
          partner={partner}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </section>
  );
}

function PartnerDialog({
  api,
  organizationId,
  partner,
  onClose,
}: {
  readonly api: AdminApi;
  readonly organizationId: string;
  readonly partner: Partner | null;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apps.partner');
  const formId = useId();
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.apps.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<PartnerValues>({
    defaultValues: {
      name: partner?.name ?? '',
      contactEmail: partner?.contactEmail ?? '',
      websiteUrl: partner?.websiteUrl ?? '',
    },
  });
  const save = useMutation({
    mutationFn: ({ contactEmail, name, websiteUrl }: PartnerValues) =>
      api.updatePartner({
        params: { orgId: organizationId },
        body: {
          name: name.trim(),
          contactEmail: contactEmail.trim(),
          websiteUrl: websiteUrl.trim() === '' ? null : websiteUrl.trim(),
        },
      }),
    meta: { failures: 'local' },
    onSuccess: (saved) => {
      queryClient.setQueryData(partnerQuery(api, organizationId).queryKey, saved);
      toast({ title: t('saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      const rest = applyFieldIssues(error, form.setError, FIELDS);
      const placed = FIELDS.some((field) => form.getFieldState(field).error !== undefined);
      if (placed && rest.length === 0) return;
      form.setError('root', {
        message:
          problemMeta(error, 'reason') === 'email_not_verified'
            ? t('verifyEmail')
            : describeFailure(error),
      });
    },
  });
  const submit = form.handleSubmit((values) => {
    save.mutate(values);
  });
  return (
    <FormDialog
      title={t(partner === null ? 'become' : 'edit')}
      description={t('dialogDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t('save')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <fieldset disabled={save.isPending} className="contents">
          <TextField
            name="name"
            label={t('name')}
            description={t('nameHelp')}
            maxLength={APP_NAME_MAX}
          />
          <TextField
            name="contactEmail"
            type="email"
            dir="ltr"
            label={t('contactEmail')}
            description={t('contactEmailHelp')}
          />
          <TextField name="websiteUrl" type="url" dir="ltr" label={t('websiteUrl')} />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
