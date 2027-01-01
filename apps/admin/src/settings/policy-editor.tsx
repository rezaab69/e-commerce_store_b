// The editor of one policy (CNT-005, P4.11.1): its text, a starter template while there is none, and
// what someone else saved meanwhile, as the collection editor resolves it.
import { ApiError } from '@sb/api-client';
import { Policy as PolicySchema } from '@sb/contracts';
import { Banner, Button, Form, PageHeader, SaveBar, useToast } from '@sb/ui';
import { RichTextEditor } from '@sb/ui/rich-text';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeftIcon, ExternalLinkIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  type MeStore,
  policiesQuery,
  type Policy,
  policyQuery,
  storeQuery,
} from '../api.ts';
import { useRichTextLabels } from '../catalog/rich-text-labels.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { storefrontUrl } from '../env.ts';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';

const FORM_ID = 'policy-editor';

/** Something to fill in, as the templates mark it. */
const PLACEHOLDER = /\[[^\]]+\]/u;

export function PolicyEditor({
  api,
  store,
  policy,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly policy: Policy;
}): JSX.Element {
  const t = useTranslations('admin.settings.policies');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.settings.policies.errors');
  const describeFailure = useDescribeFailure();
  const richTextLabels = useRichTextLabels();
  const details = useQuery(storeQuery(api, store.id));
  const domain = details.data?.primaryDomain ?? null;
  const editable = can(store, 'content:write');
  const params = { storeId: store.id, policyType: policy.type };
  const [saved, setSaved] = useState(policy);
  const [conflict, setConflict] = useState<Policy | null>(null);
  const form = useForm({ defaultValues: { bodyHtml: policy.bodyHtml } });
  const { isDirty } = form.formState;
  const bodyHtml = useWatch({ control: form.control, name: 'bodyHtml' });

  const save = useMutation({
    mutationFn: (request: { readonly bodyHtml: string; readonly expectedVersion: number }) =>
      api.replacePolicy({
        params,
        body: { bodyHtml: request.bodyHtml },
        expectedVersion: request.expectedVersion,
      }),
    meta: { failures: 'local' },
    onSuccess: async (answer) => {
      setConflict(null);
      setSaved(answer);
      form.reset({ bodyHtml: answer.bodyHtml });
      queryClient.setQueryData(policyQuery(api, store.id, policy.type).queryKey, answer);
      toast(
        answer.isWritten
          ? { title: t('saved'), tone: 'success' }
          : { title: t('takenDown'), description: t('takenDownDescription') },
      );
      await queryClient.invalidateQueries({ queryKey: policiesQuery(api, store.id).queryKey });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = PolicySchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const template = useMutation({
    mutationFn: () => api.getPolicyTemplate({ params }),
    meta: { failures: 'local' },
    onSuccess: (answer) => {
      form.setValue('bodyHtml', answer.bodyHtml, { shouldDirty: true });
    },
    onError: (error) => {
      toast({ title: t('templateFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      save.mutate({ ...values, expectedVersion });
    });

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 pb-24">
      <UnsavedChanges when={isDirty && !save.isPending} />
      <PageHeader
        title={t(`types.${policy.type}`)}
        description={editable ? t('editorDescription') : t('readOnly')}
        back={
          <Link
            to="/stores/$storeId/settings/policies"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={
          domain === null || !saved.isWritten ? null : (
            <Button variant="secondary" asChild>
              <a
                href={new URL(`/policies/${policy.type}`, storefrontUrl(domain)).href}
                target="_blank"
                rel="noreferrer"
              >
                {t('viewPolicy')}
                <ExternalLinkIcon aria-hidden className="size-4" />
                <span className="sr-only">{t('newTab')}</span>
              </a>
            </Button>
          )
        }
      />
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={t('conflictDescription')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setSaved(conflict);
                  form.reset({ bodyHtml: conflict.bodyHtml });
                  setConflict(null);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button onClick={() => void submit(conflict.version)()}>
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable && bodyHtml === '' ? (
        <Banner
          title={t('templateTitle')}
          description={t('templateDescription')}
          action={
            <Button
              variant="secondary"
              disabled={template.isPending}
              onClick={() => {
                template.mutate();
              }}
            >
              {t('useTemplate')}
            </Button>
          }
        />
      ) : null}
      {editable && PLACEHOLDER.test(bodyHtml) ? (
        <Banner tone="warning" title={t('placeholders')} />
      ) : null}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(saved.version)(event)}
      >
        <Controller
          control={form.control}
          name="bodyHtml"
          render={({ field }) => (
            <RichTextEditor
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              label={t('body')}
              labels={richTextLabels}
              disabled={!editable || save.isPending}
            />
          )}
        />
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty}
          message={t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          onDiscard={() => {
            form.reset();
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </div>
  );
}
