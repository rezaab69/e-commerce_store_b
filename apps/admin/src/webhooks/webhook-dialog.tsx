// Making a webhook, or changing one (P8-WP2).
import { WEBHOOK_NAME_MAX, WEBHOOK_TOPICS } from '@sb/contracts';
import { Checkbox, Form, Label, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, Webhook } from '../api.ts';
import type { MadeToken } from '../api-tokens/token-dialogs.tsx';
import { applyFieldIssues, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import { useTopicName } from './topics.ts';

const FIELDS = ['name', 'url', 'topics'] as const;

interface WebhookValues {
  readonly name: string;
  readonly url: string;
  readonly topics: readonly string[];
}

export function WebhookDialog({
  api,
  store,
  webhook,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new one. */
  readonly webhook: Webhook | null;
  /** With the secret of a new webhook, `null` after a change. */
  readonly onSaved: (made: MadeToken | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const formId = useId();
  const describeError = useDescribeError('admin.webhooks.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<WebhookValues>({
    defaultValues: {
      name: webhook?.name ?? '',
      url: webhook?.url ?? '',
      topics: webhook?.topics ?? [],
    },
  });
  const topics = useWatch({ control: form.control, name: 'topics' });
  const save = useMutation({
    mutationFn: async ({ name, topics: wanted, url }: WebhookValues): Promise<MadeToken | null> => {
      const body = { name, url, topics: [...wanted] };
      if (webhook !== null) {
        await api.updateWebhook({ params: { storeId: store.id, webhookId: webhook.id }, body });
        return null;
      }
      const made = await api.createWebhook({ params: { storeId: store.id }, body });
      return { name: made.webhook.name, secret: made.secret };
    },
    meta: { failures: 'local' },
    onSuccess: onSaved,
    onError: (error) => {
      const rest = applyFieldIssues(error, form.setError, FIELDS);
      const placed = FIELDS.some((field) => form.getFieldState(field).error !== undefined);
      if (placed && rest.length === 0) return;
      form.setError('root', { message: describeFailure(error) });
    },
  });
  const submit = form.handleSubmit((values) => {
    const name = values.name.trim();
    const url = values.url.trim();
    if (values.topics.length === 0) form.setError('topics', { type: 'required' });
    if (url === '') form.setError('url', { type: 'required' }, { shouldFocus: true });
    if (name === '') form.setError('name', { type: 'required' }, { shouldFocus: true });
    if (name === '' || url === '' || values.topics.length === 0) return;
    save.mutate({ ...values, name, url });
  });
  const topicsError = form.formState.errors.topics;
  return (
    <FormDialog
      title={webhook === null ? t('create') : t('editNamed', { name: webhook.name })}
      description={t(webhook === null ? 'createDescription' : 'editDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t(webhook === null ? 'create' : 'save')}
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
            maxLength={WEBHOOK_NAME_MAX}
          />
          <TextField name="url" type="url" dir="ltr" label={t('url')} description={t('urlHelp')} />
          <TopicPicker
            store={store}
            value={topics}
            initial={webhook?.topics ?? []}
            error={
              topicsError === undefined
                ? undefined
                : describeError('topics', {
                    type: topicsError.type ?? 'invalid',
                    ...(topicsError.message === undefined ? {} : { message: topicsError.message }),
                  })
            }
            onChange={(chosen) => {
              form.clearErrors('topics');
              form.setValue('topics', chosen, { shouldDirty: true });
            }}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}

function TopicPicker({
  store,
  value,
  initial,
  error,
  onChange,
}: {
  readonly store: MeStore;
  readonly value: readonly string[];
  /** What the webhook hears of already, which may be kept or taken away. */
  readonly initial: readonly string[];
  readonly error: string | undefined;
  readonly onChange: (value: readonly string[]) => void;
}): JSX.Element {
  const t = useTranslations('admin.webhooks');
  const nameOf = useTopicName();
  const id = useId();
  return (
    <fieldset
      className="flex flex-col gap-3"
      aria-describedby={error === undefined ? `${id}-help` : `${id}-help ${id}-error`}
    >
      <legend className="mb-1 text-sm font-medium">{t('topics')}</legend>
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {t('topicsHelp')}
      </p>
      {error === undefined ? null : (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="grid max-h-72 gap-2 overflow-y-auto rounded-md border border-border p-3 sm:grid-cols-2">
        {WEBHOOK_TOPICS.map(({ topic, permission }) => (
          <span key={topic} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${topic}`}
              disabled={!can(store, permission) && !initial.includes(topic)}
              checked={value.includes(topic)}
              onChange={({ target: { checked } }) => {
                onChange(checked ? [...value, topic] : value.filter((chosen) => chosen !== topic));
              }}
            />
            <Label htmlFor={`${id}-${topic}`} className="font-normal">
              {nameOf(topic)}
            </Label>
          </span>
        ))}
      </div>
    </fieldset>
  );
}
