// Registering an app, or changing one (P8.3.1, P8.3.2; ADR-027).
import {
  API_TOKEN_PERMISSIONS,
  APP_NAME_MAX,
  type ApiTokenPermission,
  type AppExtension,
  isApiTokenPermission,
  WEBHOOK_TOPICS,
} from '@sb/contracts';
import { Checkbox, Form, Label, SelectField, TextareaField, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, MeStore, OwnApp } from '../api.ts';
import { PermissionPicker } from '../api-tokens/permission-picker.tsx';
import type { MadeToken } from '../api-tokens/token-dialogs.tsx';
import { areComplete, ExtensionsField } from './app-extensions.tsx';
import { applyFieldIssues, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { useTopicName } from '../webhooks/topics.ts';

const FIELDS = ['name', 'storeId', 'permissions', 'redirectUrls', 'embedUrl', 'eventsUrl'] as const;

/** An app for many stores, in the choice of its store. */
const MANY = 'many';

interface AppValues {
  readonly name: string;
  readonly storeId: string;
  readonly permissions: readonly ApiTokenPermission[];
  /** One on each line. */
  readonly redirectUrls: string;
  readonly embedUrl: string;
  readonly eventsUrl: string;
  readonly topics: readonly string[];
  readonly extensions: readonly AppExtension[];
}

const linesOf = (text: string): readonly string[] =>
  text
    .split(/\s+/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

export function AppDialog({
  api,
  organizationId,
  stores,
  isPartner,
  app,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly organizationId: string;
  /** The organization's, for a custom app. */
  readonly stores: readonly MeStore[];
  readonly isPartner: boolean;
  /** `null` for a new one. */
  readonly app: OwnApp | null;
  /** With the secret of a new app, `null` after a change. */
  readonly onSaved: (made: MadeToken | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apps');
  const formId = useId();
  const describeError = useDescribeError('admin.apps.errors');
  const describeFailure = useDescribeFailure();
  const initial = app?.permissions.filter(isApiTokenPermission) ?? [];
  const form = useForm<AppValues>({
    defaultValues: {
      name: app?.name ?? '',
      storeId: isPartner ? MANY : (stores[0]?.id ?? ''),
      permissions: initial,
      redirectUrls: app?.redirectUrls.join('\n') ?? '',
      embedUrl: app?.embedUrl ?? '',
      eventsUrl: app?.events?.url ?? '',
      topics: app?.events?.topics ?? [],
      extensions: app?.extensions ?? [],
    },
  });
  const [permissions, topics, eventsUrl, extensions] = useWatch({
    control: form.control,
    name: ['permissions', 'topics', 'eventsUrl', 'extensions'],
  });
  const save = useMutation({
    mutationFn: async (values: AppValues): Promise<MadeToken | null> => {
      const url = values.eventsUrl.trim();
      const readable = topicsOf(values.permissions);
      const body = {
        name: values.name,
        permissions: [...values.permissions],
        redirectUrls: [...linesOf(values.redirectUrls)],
        embedUrl: values.embedUrl.trim() === '' ? null : values.embedUrl.trim(),
        events:
          url === ''
            ? null
            : { url, topics: values.topics.filter((topic) => readable.includes(topic)) },
        extensions: values.extensions.map((one) => ({ ...one, name: one.name.trim() })),
      };
      if (app !== null) {
        await api.updateApp({ params: { orgId: organizationId, appId: app.id }, body });
        return null;
      }
      const made = await api.createApp({
        params: { orgId: organizationId },
        body: { ...body, storeId: values.storeId === MANY ? null : values.storeId },
      });
      return { name: made.app.name, secret: made.clientSecret };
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
    const redirects = linesOf(values.redirectUrls);
    if (name === '') form.setError('name', { type: 'required' }, { shouldFocus: true });
    if (values.permissions.length === 0) form.setError('permissions', { type: 'required' });
    if (redirects.length === 0) form.setError('redirectUrls', { type: 'required' });
    if (name === '' || values.permissions.length === 0 || redirects.length === 0) return;
    if (!areComplete(values.extensions)) {
      form.setError('root', { message: t('extensions.incomplete') });
      return;
    }
    save.mutate({ ...values, name });
  });
  const permissionsError = form.formState.errors.permissions;
  const storeOptions = [
    ...(isPartner ? [{ value: MANY, label: t('manyStores') }] : []),
    ...stores.map(({ id, name }) => ({ value: id, label: name })),
  ];
  return (
    <FormDialog
      title={app === null ? t('create') : t('editNamed', { name: app.name })}
      description={t(app === null ? 'createDescription' : 'editDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t(app === null ? 'create' : 'save')}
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
          {app === null ? (
            <SelectField
              name="storeId"
              label={t('forStore')}
              description={t('forStoreHelp')}
              options={storeOptions}
            />
          ) : null}
          <TextareaField
            name="redirectUrls"
            label={t('redirectUrls')}
            description={t('redirectUrlsHelp')}
            dir="ltr"
            rows={2}
            spellCheck={false}
          />
          <PermissionPicker
            store={null}
            offered={API_TOKEN_PERMISSIONS}
            value={permissions}
            initial={initial}
            help={t('permissionsHelp')}
            error={
              permissionsError === undefined
                ? undefined
                : describeError('permissions', {
                    type: permissionsError.type ?? 'invalid',
                    ...(permissionsError.message === undefined
                      ? {}
                      : { message: permissionsError.message }),
                  })
            }
            onChange={(chosen) => {
              form.clearErrors('permissions');
              form.setValue('permissions', chosen, { shouldDirty: true });
            }}
          />
          <TextField
            name="embedUrl"
            type="url"
            dir="ltr"
            label={t('embedUrl')}
            description={t('embedUrlHelp')}
          />
          <TextField
            name="eventsUrl"
            type="url"
            dir="ltr"
            label={t('eventsUrl')}
            description={t('eventsUrlHelp')}
          />
          {eventsUrl.trim() === '' ? null : (
            <AppTopics
              permissions={permissions}
              value={topics}
              onChange={(chosen) => {
                form.setValue('topics', chosen, { shouldDirty: true });
              }}
            />
          )}
          <ExtensionsField
            value={extensions}
            onChange={(changed) => {
              form.setValue('extensions', changed, { shouldDirty: true });
            }}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}

const topicsOf = (permissions: readonly ApiTokenPermission[]): readonly string[] =>
  WEBHOOK_TOPICS.filter(({ permission }) => permissions.includes(permission)).map(
    ({ topic }) => topic,
  );

/** Only the events whose data the app asks for. */
function AppTopics({
  permissions,
  value,
  onChange,
}: {
  readonly permissions: readonly ApiTokenPermission[];
  readonly value: readonly string[];
  readonly onChange: (value: readonly string[]) => void;
}): JSX.Element {
  const t = useTranslations('admin.apps');
  const nameOf = useTopicName();
  const id = useId();
  const offered = topicsOf(permissions);
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-help`}>
      <legend className="mb-1 text-sm font-medium">{t('topics')}</legend>
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {t('topicsHelp')}
      </p>
      <div className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2">
        {offered.map((topic) => (
          <span key={topic} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${topic}`}
              checked={value.includes(topic)}
              onChange={({ target: { checked } }) => {
                onChange(checked ? [...value, topic] : value.filter((each) => each !== topic));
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
