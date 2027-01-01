// The roles a store makes for itself (IDN-012; P8.7.1), in Settings → Staff & permissions.
import {
  CUSTOM_ROLE_PERMISSIONS,
  CUSTOM_ROLES_MAX,
  isPermission,
  type Permission,
  ROLE_NAME_MAX,
} from '@sb/contracts';
import { Button, ConfirmDialog, Form, TextField, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import { PermissionList, PermissionPicker } from '../api-tokens/permission-picker.tsx';
import { type AdminApi, ME_QUERY_KEY, membersQuery, type MeStore, rolesQuery } from '../api.ts';
import { applyFieldIssues, problemMeta, useDescribeError, useDescribeFailure } from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';

type Role = Awaited<ReturnType<AdminApi['listRoles']>>['data'][number];

interface RoleValues {
  readonly name: string;
  readonly permissions: readonly Permission[];
}

const FIELDS = ['name', 'permissions'] as const;

export function OwnRoles({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element | null {
  const t = useTranslations('admin.settings.staff.roles');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  /** `null` for none, `new` for one to be made. */
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Role | null>(null);
  const roles = useQuery(rolesQuery(api, store.id)).data?.data;
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: rolesQuery(api, store.id).queryKey }),
      queryClient.invalidateQueries({ queryKey: membersQuery(api, store.id).queryKey }),
      queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
    ]);
  const remove = useMutation({
    mutationFn: (role: Role) => api.deleteRole({ params: { storeId: store.id, roleId: role.id } }),
    meta: { failures: 'local' },
    onSuccess: async (_result, role) => {
      toast({ title: t('deleted', { name: role.name }), tone: 'success' });
      setDeleting(null);
      await refresh();
    },
    onError: (error) => {
      toast({
        title: t('notDeleted'),
        description:
          problemMeta(error, 'reason') === 'role_in_use' ? t('inUse') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  if (roles === undefined) return null;
  const own = roles.filter((role) => role.kind === 'custom');
  return (
    <section aria-labelledby="staff-roles" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="staff-roles" className="text-base font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-fg-muted">{t('description')}</p>
      </div>
      {own.length === 0 ? null : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface-raised">
          {own.map((role) => (
            <li key={role.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="flex min-w-0 flex-col gap-2">
                <span className="font-medium">{role.name}</span>
                <PermissionList permissions={role.permissions} />
              </div>
              {/* Nobody changes a role that may do more than they may themselves. */}
              {role.permissions.every((permission) => can(store, permission)) ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={t('editNamed', { name: role.name })}
                    onClick={() => {
                      setEditing(role);
                    }}
                  >
                    {t('edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger-ghost"
                    aria-label={t('deleteNamed', { name: role.name })}
                    onClick={() => {
                      setDeleting(role);
                    }}
                  >
                    {t('delete')}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <Button
        variant="secondary"
        className="self-start"
        disabled={own.length >= CUSTOM_ROLES_MAX}
        onClick={() => {
          setEditing('new');
        }}
      >
        {t('create')}
      </Button>
      {editing === null ? null : (
        <RoleDialog
          api={api}
          store={store}
          role={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={async (name) => {
            toast({ title: t('saved', { name }), tone: 'success' });
            setEditing(null);
            await refresh();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('deleteTitle', { name: deleting?.name ?? '' })}
        description={t('deleteDescription')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting !== null) remove.mutate(deleting);
        }}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </section>
  );
}

function RoleDialog({
  api,
  store,
  role,
  onSaved,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new one. */
  readonly role: Role | null;
  readonly onSaved: (name: string) => Promise<void>;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.staff.roles');
  const formId = useId();
  const describeError = useDescribeError('admin.settings.staff.roles.errors');
  const describeFailure = useDescribeFailure();
  const initial = role?.permissions.filter(isPermission) ?? [];
  const form = useForm<RoleValues>({
    defaultValues: { name: role?.name ?? '', permissions: initial },
  });
  const permissions = useWatch({ control: form.control, name: 'permissions' });
  const save = useMutation({
    mutationFn: (values: RoleValues) => {
      const body = { name: values.name, permissions: [...values.permissions] };
      return role === null
        ? api.createRole({ params: { storeId: store.id }, body })
        : api.updateRole({ params: { storeId: store.id, roleId: role.id }, body });
    },
    meta: { failures: 'local' },
    onSuccess: ({ name }) => onSaved(name),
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
  const chosenError = form.formState.errors.permissions;
  return (
    <FormDialog
      title={role === null ? t('create') : t('editNamed', { name: role.name })}
      description={t(role === null ? 'createDescription' : 'editDescription')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={save.isPending}
      saveLabel={t(role === null ? 'create' : 'save')}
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
            maxLength={ROLE_NAME_MAX}
          />
          <PermissionPicker
            store={store}
            offered={CUSTOM_ROLE_PERMISSIONS}
            value={permissions}
            initial={initial}
            help={t('permissionsHelp')}
            error={
              chosenError === undefined
                ? undefined
                : describeError('permissions', { type: chosenError.type ?? 'invalid' })
            }
            onChange={(chosen) => {
              form.clearErrors('permissions');
              form.setValue('permissions', chosen, { shouldDirty: true });
            }}
          />
        </fieldset>
      </Form>
    </FormDialog>
  );
}
