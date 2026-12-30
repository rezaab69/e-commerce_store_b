// Making, changing and rotating an API token (P8-WP1). The secret is shown once, in the dialog that
// made it: the platform keeps only its hash.
import {
  API_TOKEN_NAME_MAX,
  API_TOKEN_PERMISSIONS,
  type ApiTokenPermission,
  isApiTokenPermission,
} from '@sb/contracts';
import {
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Form,
  Input,
  Label,
  SelectField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId, useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, ApiToken, MeStore } from '../api.ts';
import { applyFieldIssues, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { PermissionPicker } from './permission-picker.tsx';

/** The lives to choose from, in days; `never` works until it is revoked. */
const LIVES = ['30', '90', '365', 'never'] as const;
/** For how many hours the secret before goes on working. */
const OVERLAPS = ['0', '1', '24', '168'] as const;

const FIELDS = ['name', 'permissions'] as const;

interface TokenValues {
  readonly name: string;
  readonly permissions: readonly ApiTokenPermission[];
  readonly life: (typeof LIVES)[number];
}

export interface MadeToken {
  readonly name: string;
  readonly secret: string;
}

/** Makes a token, or changes the name and the permissions of `token`. */
export function TokenDialog({
  api,
  store,
  token,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new one. */
  readonly token: ApiToken | null;
  /** With the secret of a new token, `null` after a change. */
  readonly onSaved: (made: MadeToken | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const formId = useId();
  const describeError = useDescribeError('admin.apiTokens.errors');
  const describeFailure = useDescribeFailure();
  const initial = token?.permissions.filter(isApiTokenPermission) ?? [];
  const form = useForm<TokenValues>({
    defaultValues: { name: token?.name ?? '', permissions: initial, life: '365' },
  });
  const permissions = useWatch({ control: form.control, name: 'permissions' });
  const save = useMutation({
    mutationFn: async (values: TokenValues): Promise<MadeToken | null> => {
      const body = { name: values.name, permissions: [...values.permissions] };
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether a token is being changed or made; compares with no secret
      if (token !== null) {
        await api.updateApiToken({ params: { storeId: store.id, apiTokenId: token.id }, body });
        return null;
      }
      const made = await api.createApiToken({
        params: { storeId: store.id },
        body: { ...body, expiresInDays: values.life === 'never' ? null : Number(values.life) },
      });
      return { name: made.token.name, secret: made.secret };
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
    if (name === '') form.setError('name', { type: 'required' }, { shouldFocus: true });
    if (values.permissions.length === 0) form.setError('permissions', { type: 'required' });
    if (name === '' || values.permissions.length === 0) return;
    save.mutate({ ...values, name });
  });
  const permissionsError = form.formState.errors.permissions;
  return (
    <FormDialog
      title={token === null ? t('create') : t('editNamed', { name: token.name })}
      description={t(token === null ? 'createDescription' : 'editDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t(token === null ? 'create' : 'save')}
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
            maxLength={API_TOKEN_NAME_MAX}
          />
          <PermissionPicker
            store={store}
            offered={API_TOKEN_PERMISSIONS}
            value={permissions}
            initial={initial}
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
          {token === null ? (
            <SelectField
              name="life"
              label={t('life')}
              description={t('lifeHelp')}
              options={LIVES.map((life) => ({
                value: life,
                label: life === 'never' ? t('never') : t('days', { count: Number(life) }),
              }))}
            />
          ) : null}
        </fieldset>
      </Form>
    </FormDialog>
  );
}

/** Gives `token` a new secret; the one before works on for as long as chosen. */
export function RotateDialog({
  api,
  store,
  token,
  onRotated,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly token: ApiToken;
  readonly onRotated: (made: MadeToken) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const formId = useId();
  const describeError = useDescribeError('admin.apiTokens.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<{ overlap: (typeof OVERLAPS)[number] }>({
    defaultValues: { overlap: '24' },
  });
  const rotate = useMutation({
    mutationFn: (overlapHours: number) =>
      api.rotateApiToken({
        params: { storeId: store.id, apiTokenId: token.id },
        body: { overlapHours },
      }),
    meta: { failures: 'local' },
    onSuccess: ({ token: { name }, secret }) => {
      onRotated({ name, secret });
    },
    onError: (error) => {
      form.setError('root', { message: describeFailure(error) });
    },
  });
  const submit = form.handleSubmit(({ overlap }) => {
    rotate.mutate(Number(overlap));
  });
  return (
    <FormDialog
      title={t('rotateNamed', { name: token.name })}
      description={t('rotateDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={rotate.isPending}
      saveLabel={t('rotate')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => void submit(event)}
      >
        <SelectField
          name="overlap"
          label={t('overlap')}
          description={t('overlapHelp')}
          options={OVERLAPS.map((hours) => ({
            value: hours,
            label: t('hours', { count: Number(hours) }),
          }))}
        />
      </Form>
    </FormDialog>
  );
}

/** The secret of a token or a webhook, this once. */
export function SecretDialog({
  made,
  description,
  onClose,
}: {
  readonly made: MadeToken;
  /** What the secret is for; by default that of a token. */
  readonly description?: string;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.apiTokens');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const id = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('secretOf', { name: made.name })}</DialogTitle>
          <DialogDescription>{description ?? t('secretDescription')}</DialogDescription>
        </DialogHeader>
        <Banner tone="warning" title={t('once')} />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id}>{t('secret')}</Label>
          <div className="flex gap-2">
            <Input
              id={id}
              ref={fieldRef}
              readOnly
              dir="ltr"
              className="font-mono text-xs"
              value={made.secret}
              onFocus={(event) => {
                event.target.select();
              }}
            />
            <Button
              variant="secondary"
              onClick={() => {
                // Where the browser does not let the page copy, the secret is selected instead.
                navigator.clipboard.writeText(made.secret).then(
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
        </div>
        <DialogFooter>
          <Button onClick={onClose}>{t('done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
