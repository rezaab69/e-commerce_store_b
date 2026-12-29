// A partner app in the marketplace, from the partner's side (P8.5.2; ADR-029): what became of the
// listing, sending one for review, and taking it back.
import {
  APP_CATEGORIES,
  APP_DESCRIPTION_MAX,
  APP_TAGLINE_MAX,
  type AppCategory,
} from '@sb/contracts';
import {
  Badge,
  type BadgeTone,
  Button,
  Form,
  SelectField,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { type AdminApi, type AppSubmission, appSubmissionsQuery, type OwnApp } from '../api.ts';
import {
  applyFieldIssues,
  messageKeyOf,
  problemMeta,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';
import { DeleteDialog, FormDialog } from '../settings/settings-page.tsx';

const TONES: Readonly<Record<AppSubmission['status'], BadgeTone>> = {
  waiting: 'neutral',
  reviewing: 'accent',
  accepted: 'success',
  returned: 'warning',
  replaced: 'neutral',
  withdrawn: 'neutral',
};

const FIELDS = [
  'tagline',
  'description',
  'category',
  'installUrl',
  'supportEmail',
  'privacyUrl',
] as const;

type ListingValues = Readonly<Record<Exclude<(typeof FIELDS)[number], 'category'>, string>> & {
  readonly category: AppCategory;
};

export function AppListing({
  api,
  organizationId,
  app,
  submissions,
}: {
  readonly api: AdminApi;
  readonly organizationId: string;
  readonly app: OwnApp;
  /** Of the organization, the newest first. */
  readonly submissions: readonly AppSubmission[];
}): JSX.Element {
  const t = useTranslations('admin.apps.listing');
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const [isOpen, setIsOpen] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const own = submissions.filter(({ appId }) => appId === app.id);
  const [latest] = own;
  const listed = own.find(({ status }) => status === 'accepted');
  const isCurrent = own.some(({ status }) => ['waiting', 'reviewing', 'accepted'].includes(status));
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: appSubmissionsQuery(api, organizationId).queryKey,
    });
  const withdraw = useMutation({
    mutationFn: () => api.withdrawAppListing({ params: { orgId: organizationId, appId: app.id } }),
    meta: { failures: 'local' },
    onSuccess: () => {
      toast({ title: t('withdrawn'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('withdrawFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: async () => {
      setIsLeaving(false);
      await refresh();
    },
  });
  // More than was reviewed reaches no store of others until it is reviewed.
  const unreviewed = app.permissions.filter(
    (permission) => listed !== undefined && !listed.permissions.includes(permission),
  );
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t('title')}</span>
        {latest === undefined ? (
          <span className="text-fg-muted">{t('none')}</span>
        ) : (
          <Badge tone={TONES[latest.status]}>{t(`statuses.${latest.status}`)}</Badge>
        )}
        {listed !== undefined && listed !== latest ? (
          <span className="text-fg-muted">{t('listedMeanwhile')}</span>
        ) : null}
      </div>
      {latest === undefined || latest.note === null ? null : (
        <p dir="auto" className="whitespace-pre-wrap wrap-anywhere">
          {latest.note}
        </p>
      )}
      {unreviewed.length > 0 && latest === listed ? (
        <p className="text-fg-muted">{t('unreviewed', { count: unreviewed.length })}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label={t(isCurrent ? 'changeNamed' : 'submitNamed', { name: app.name })}
          onClick={() => {
            setIsOpen(true);
          }}
        >
          {t(isCurrent ? 'change' : 'submit')}
        </Button>
        {isCurrent ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('withdrawNamed', { name: app.name })}
            onClick={() => {
              setIsLeaving(true);
            }}
          >
            {t('withdraw')}
          </Button>
        ) : null}
      </div>
      {isOpen ? (
        <ListingDialog
          api={api}
          organizationId={organizationId}
          app={app}
          latest={latest ?? null}
          onSent={() => {
            setIsOpen(false);
            toast({ title: t('sent'), description: t('sentDescription'), tone: 'success' });
            void refresh();
          }}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      ) : null}
      <DeleteDialog
        deletion={
          isLeaving
            ? {
                title: t('withdrawTitle', { name: app.name }),
                description: t('withdrawDescription'),
                run: () => Promise.resolve(),
              }
            : null
        }
        pending={withdraw.isPending}
        confirmLabel={t('withdraw')}
        cancelLabel={t('cancel')}
        onConfirm={() => {
          withdraw.mutate();
        }}
        onClose={() => {
          setIsLeaving(false);
        }}
      />
    </div>
  );
}

function ListingDialog({
  api,
  organizationId,
  app,
  latest,
  onSent,
  onClose,
}: {
  readonly api: AdminApi;
  readonly organizationId: string;
  readonly app: OwnApp;
  readonly latest: AppSubmission | null;
  readonly onSent: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apps.listing');
  const tCategories = useTranslations('admin.marketplace.categories');
  const formId = useId();
  const describeError = useDescribeError('admin.apps.listing.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<ListingValues>({
    defaultValues: {
      tagline: latest?.tagline ?? '',
      description: latest?.description ?? '',
      category: latest?.category ?? 'marketing',
      installUrl: latest?.installUrl ?? '',
      supportEmail: latest?.supportEmail ?? '',
      privacyUrl: latest?.privacyUrl ?? '',
    },
  });
  const send = useMutation({
    mutationFn: (values: ListingValues) =>
      api.submitAppListing({
        params: { orgId: organizationId, appId: app.id },
        body: { ...values },
      }),
    meta: { failures: 'local' },
    onSuccess: onSent,
    onError: (error) => {
      const rest = applyFieldIssues(error, form.setError, FIELDS);
      const placed = FIELDS.some((field) => form.getFieldState(field).error !== undefined);
      if (placed && rest.length === 0) return;
      form.setError('root', {
        message:
          problemMeta(error, 'reason') === 'not_a_partner'
            ? t('notPartner')
            : describeFailure(error),
      });
    },
  });
  return (
    <FormDialog
      title={t('dialogTitle', { name: app.name })}
      description={t('dialogDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={send.isPending}
      saveLabel={t('send')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            send.mutate(values);
          })(event)
        }
      >
        <fieldset disabled={send.isPending} className="contents">
          <TextField
            name="tagline"
            label={t('tagline')}
            description={t('taglineHelp')}
            maxLength={APP_TAGLINE_MAX}
          />
          <TextareaField
            name="description"
            label={t('description')}
            description={t('descriptionHelp')}
            maxLength={APP_DESCRIPTION_MAX}
            rows={6}
          />
          <SelectField
            name="category"
            label={t('category')}
            options={APP_CATEGORIES.map((value) => ({
              value,
              label: tCategories(messageKeyOf(value)),
            }))}
          />
          <TextField
            name="installUrl"
            type="url"
            dir="ltr"
            label={t('installUrl')}
            description={t('installUrlHelp')}
          />
          <TextField
            name="supportEmail"
            type="email"
            dir="ltr"
            label={t('supportEmail')}
            description={t('supportEmailHelp')}
          />
          <TextField name="privacyUrl" type="url" dir="ltr" label={t('privacyUrl')} />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
