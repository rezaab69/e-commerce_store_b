import { zodResolver } from '@hookform/resolvers/zod';
import { CreateInvitationRequest, UpdateMemberRequest } from '@sb/contracts';
import { createFormatters } from '@sb/i18n';
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Form,
  LoadingState,
  Page,
  PageHeader,
  SelectField,
  Skeleton,
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronLeftIcon, MailIcon } from 'lucide-react';
import { type JSX, useId, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';
import type { z } from 'zod';

import {
  type AdminApi,
  invitationsQuery,
  ME_QUERY_KEY,
  meQuery,
  type MeStore,
  membersQuery,
  rolesQuery,
  storeQuery,
} from '../../../../../api.ts';
import {
  applyFieldIssues,
  problemCodeOf,
  problemMeta,
  useDescribeError,
  useDescribeFailure,
} from '../../../../../errors.ts';
import { OwnRoles } from '../../../../../staff/roles.tsx';
import { OrganizationMfa } from '../../../../../settings/organization-mfa.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { PlanLink } from '../../../../../plan/usage.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Staff & permissions (IDN-004, IDN-005; P1.8.5, J7). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/staff')({
  component: StaffPage,
});

type Member = Awaited<ReturnType<AdminApi['listMembers']>>['data'][number];
type Invitation = Awaited<ReturnType<AdminApi['listInvitations']>>['data'][number];
type Role = Awaited<ReturnType<AdminApi['listRoles']>>['data'][number];

const OWNER = 'owner';

/** The roles this user may give: the Owner role only with `store:transfer`. */
function assignableRoles(store: MeStore, roles: readonly Role[]): readonly Role[] {
  return roles.filter((role) => role.key !== OWNER || can(store, 'store:transfer'));
}

function useStoreFormatters() {
  const locale = useLocale();
  const { api } = Route.useRouteContext();
  const store = useCurrentStore();
  const details = useQuery(storeQuery(api, store.id));
  // Dates are shown in the store's time zone (NFR-I18N-03).
  const timeZone = details.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useMemo(() => createFormatters({ locale, timeZone }), [locale, timeZone]);
}

function StaffPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="staff:manage">
      <Staff store={store} />
    </RequirePermission>
  );
}

function Staff({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.settings.staff');
  const { api } = Route.useRouteContext();
  const describeFailure = useDescribeFailure();
  const members = useQuery(membersQuery(api, store.id));
  const invitations = useQuery(invitationsQuery(api, store.id));
  const roles = useQuery(rolesQuery(api, store.id));
  const [inviting, setInviting] = useState(false);
  const staffMax = store.entitlements['staff.max'];
  const used =
    members.data === undefined || invitations.data === undefined
      ? null
      : members.data.data.length + invitations.data.data.length;

  return (
    <Page width="form">
      <PageHeader
        title={t('title')}
        description={t('description')}
        back={
          <Link
            to="/stores/$storeId/settings"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={
          <Button
            disabled={roles.data === undefined}
            onClick={() => {
              setInviting(true);
            }}
          >
            {t('invite')}
          </Button>
        }
      />
      {staffMax !== null && used !== null && used >= staffMax - 1 ? (
        <Banner
          tone="warning"
          title={
            used >= staffMax
              ? t('limitReached', { max: staffMax })
              : t('limitNear', { used, max: staffMax })
          }
          description={t('limitDescription')}
          action={<PlanLink store={store} />}
        />
      ) : null}
      <section aria-labelledby="staff-members" className="flex flex-col gap-3">
        <h2 id="staff-members" className="text-base font-semibold">
          {t('membersTitle')}
        </h2>
        {members.isPending ? (
          <LoadingState label={t('loadingMembers')}>
            <Skeleton className="h-32 w-full" />
          </LoadingState>
        ) : members.isError ? (
          <Banner
            tone="danger"
            title={t('loadFailed')}
            description={describeFailure(members.error)}
          />
        ) : (
          <MembersTable store={store} members={members.data.data} roles={roles.data?.data ?? []} />
        )}
      </section>
      <section aria-labelledby="staff-invitations" className="flex flex-col gap-3">
        <h2 id="staff-invitations" className="text-base font-semibold">
          {t('invitationsTitle')}
        </h2>
        {invitations.isPending ? (
          <LoadingState label={t('loadingInvitations')}>
            <Skeleton className="h-24 w-full" />
          </LoadingState>
        ) : invitations.isError ? (
          <Banner
            tone="danger"
            title={t('loadFailed')}
            description={describeFailure(invitations.error)}
          />
        ) : invitations.data.data.length === 0 ? (
          <EmptyState
            icon={<MailIcon />}
            title={t('noInvitationsTitle')}
            description={t('noInvitationsDescription')}
          />
        ) : (
          <InvitationsTable store={store} invitations={invitations.data.data} />
        )}
      </section>
      <OwnRoles api={api} store={store} />
      <OrganizationMfa api={api} store={store} />
      {roles.data === undefined ? null : (
        <InviteDialog
          open={inviting}
          onOpenChange={setInviting}
          store={store}
          roles={assignableRoles(store, roles.data.data)}
        />
      )}
    </Page>
  );
}

function MembersTable({
  store,
  members,
  roles,
}: {
  readonly store: MeStore;
  readonly members: readonly Member[];
  readonly roles: readonly Role[];
}): JSX.Element {
  const t = useTranslations('admin.settings.staff');
  const { api } = Route.useRouteContext();
  const { data: me } = useQuery(meQuery(api));
  const format = useStoreFormatters();
  const [changing, setChanging] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  return (
    <>
      <TableCard>
        <Table stacked>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.person')}</TableHead>
              <TableHead>{t('columns.role')}</TableHead>
              <TableHead>{t('columns.joined')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.map((member) => {
              // Only an owner with `store:transfer` changes or removes an owner (API design §5).
              const manageable = member.role.key !== OWNER || can(store, 'store:transfer');
              return (
                <TableRow key={member.userId}>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="font-medium">
                        {member.userId === me?.user.id
                          ? t('you', { name: member.name })
                          : member.name}
                      </span>
                      <span className="text-fg-muted">{member.email}</span>
                    </div>
                  </TableCell>
                  <TableCell>{member.role.name}</TableCell>
                  <TableCell label={t('columns.joined')} className="whitespace-nowrap">
                    {format.date(new Date(member.joinedAt), 'medium')}
                  </TableCell>
                  <TableCell>
                    {manageable ? (
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={roles.length === 0}
                          onClick={() => {
                            setChanging(member);
                          }}
                        >
                          {t('changeRole')}{' '}
                          <span className="sr-only">{t('ofPerson', { name: member.name })}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="danger-ghost"
                          onClick={() => {
                            setRemoving(member);
                          }}
                        >
                          {t('remove')}{' '}
                          <span className="sr-only">{t('removeWho', { name: member.name })}</span>
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
      {changing === null ? null : (
        <ChangeRoleDialog
          store={store}
          member={changing}
          roles={assignableRoles(store, roles)}
          onClose={() => {
            setChanging(null);
          }}
        />
      )}
      <RemoveMemberDialog
        store={store}
        member={removing}
        onClose={() => {
          setRemoving(null);
        }}
      />
    </>
  );
}

const roleSchema = UpdateMemberRequest;

function ChangeRoleDialog({
  store,
  member,
  roles,
  onClose,
}: {
  readonly store: MeStore;
  readonly member: Member;
  readonly roles: readonly Role[];
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.staff');
  const tDialog = useTranslations('ui.dialog');
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const formId = useId();
  const describeError = useDescribeError('admin.settings.staff.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof roleSchema>, unknown, z.output<typeof roleSchema>>({
    resolver: zodResolver(roleSchema),
    defaultValues: { roleId: member.role.id },
  });
  const update = useMutation({
    mutationFn: (body: z.output<typeof roleSchema>) =>
      api.updateMember({ params: { storeId: store.id, userId: member.userId }, body }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('roleChanged', { name: member.name }), tone: 'success' });
      onClose();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: membersQuery(api, store.id).queryKey }),
        queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
      ]);
    },
    onError: (error) => {
      if (problemMeta(error, 'reason') === 'last_owner') {
        form.setError('root', { message: t('lastOwner') });
      } else if (problemCodeOf(error) === 'validation_error') {
        applyFieldIssues(error, form.setError, ['roleId']);
      } else {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const rootError = form.formState.errors.root?.message;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !update.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('changeRoleTitle', { name: member.name })}</DialogTitle>
          <DialogDescription>{t('changeRoleDescription')}</DialogDescription>
        </DialogHeader>
        {rootError === undefined ? null : <Banner tone="danger" title={rootError} />}
        <Form
          id={formId}
          form={form}
          describeError={describeError}
          onSubmit={(event) =>
            void form.handleSubmit((values) => {
              update.mutate(values);
            })(event)
          }
        >
          <SelectField
            name="roleId"
            label={t('role')}
            options={roles.map((role) => ({ value: role.id, label: role.name }))}
          />
        </Form>
        <DialogFooter>
          <Button variant="secondary" disabled={update.isPending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={update.isPending}>
            {t('saveRole')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveMemberDialog({
  store,
  member,
  onClose,
}: {
  readonly store: MeStore;
  readonly member: Member | null;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.staff');
  const tDialog = useTranslations('ui.dialog');
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const remove = useMutation({
    mutationFn: (userId: string) => api.removeMember({ params: { storeId: store.id, userId } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('removed', { name: member?.name ?? '' }), tone: 'success' });
      onClose();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: membersQuery(api, store.id).queryKey }),
        queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
      ]);
    },
    onError: (error) => {
      toast({
        title: t('removeFailed'),
        description:
          problemMeta(error, 'reason') === 'last_owner' ? t('lastOwner') : describeFailure(error),
        tone: 'danger',
      });
    },
  });
  return (
    <ConfirmDialog
      open={member !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('removeTitle', { name: member?.name ?? '', storeName: store.name })}
      description={t('removeDescription', { name: member?.name ?? '' })}
      confirmLabel={t('removeConfirm')}
      cancelLabel={t('cancel')}
      closeLabel={tDialog('close')}
      pending={remove.isPending}
      onConfirm={() => {
        if (member !== null) remove.mutate(member.userId);
      }}
    />
  );
}

function InvitationsTable({
  store,
  invitations,
}: {
  readonly store: MeStore;
  readonly invitations: readonly Invitation[];
}): JSX.Element {
  const t = useTranslations('admin.settings.staff');
  const tDialog = useTranslations('ui.dialog');
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const format = useStoreFormatters();
  const describeFailure = useDescribeFailure();
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: invitationsQuery(api, store.id).queryKey });
  const resend = useMutation({
    mutationFn: (invitation: Invitation) =>
      api.resendInvitation({ params: { storeId: store.id, invitationId: invitation.id } }),
    meta: { failures: 'local' },
    onSuccess: async (invitation) => {
      toast({ title: t('resent', { email: invitation.email }), tone: 'success' });
      await refresh();
    },
    onError: (error) => {
      toast({ title: t('resendFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const revoke = useMutation({
    mutationFn: (invitation: Invitation) =>
      api.revokeInvitation({ params: { storeId: store.id, invitationId: invitation.id } }),
    meta: { failures: 'local' },
    onSuccess: async (_result, invitation) => {
      toast({ title: t('revoked', { email: invitation.email }), tone: 'success' });
      setRevoking(null);
      await refresh();
    },
    onError: (error) => {
      toast({ title: t('revokeFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <TableCard>
        <Table stacked>
          <TableHeader>
            <TableRow>
              <TableHead>{t('columns.email')}</TableHead>
              <TableHead>{t('columns.role')}</TableHead>
              <TableHead>{t('columns.status')}</TableHead>
              <TableHead>{t('columns.expires')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('columns.actions')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invitations.map((invitation) => (
              <TableRow key={invitation.id}>
                <TableCell className="font-medium">{invitation.email}</TableCell>
                <TableCell>{invitation.role.name}</TableCell>
                <TableCell>
                  <Badge tone={invitation.status === 'pending' ? 'accent' : 'warning'}>
                    {t(`invitationStatus.${invitation.status}`)}
                  </Badge>
                </TableCell>
                <TableCell label={t('columns.expires')} className="whitespace-nowrap">
                  {format.date(new Date(invitation.expiresAt), 'medium')}
                </TableCell>
                <TableCell>
                  {invitation.role.key === OWNER && !can(store, 'store:transfer') ? null : (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={resend.isPending}
                        onClick={() => {
                          resend.mutate(invitation);
                        }}
                      >
                        {t('resend')}{' '}
                        <span className="sr-only">
                          {t('invitationTo', { email: invitation.email })}
                        </span>
                      </Button>
                      <Button
                        size="sm"
                        variant="danger-ghost"
                        onClick={() => {
                          setRevoking(invitation);
                        }}
                      >
                        {t('revoke')}{' '}
                        <span className="sr-only">
                          {t('invitationTo', { email: invitation.email })}
                        </span>
                      </Button>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={t('revokeTitle', { email: revoking?.email ?? '' })}
        description={t('revokeDescription')}
        confirmLabel={t('revokeConfirm')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={revoke.isPending}
        onConfirm={() => {
          if (revoking !== null) revoke.mutate(revoking);
        }}
      />
    </>
  );
}

const inviteSchema = CreateInvitationRequest;

function InviteDialog({
  open,
  onOpenChange,
  store,
  roles,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly store: MeStore;
  readonly roles: readonly Role[];
}): JSX.Element {
  const t = useTranslations('admin.settings.staff');
  const tDialog = useTranslations('ui.dialog');
  const { api, ids, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const formId = useId();
  const describeError = useDescribeError('admin.settings.staff.errors');
  const describeFailure = useDescribeFailure();
  const defaults = { email: '', roleId: '' };
  const form = useForm<z.input<typeof inviteSchema>, unknown, z.output<typeof inviteSchema>>({
    resolver: zodResolver(inviteSchema),
    defaultValues: defaults,
  });
  const invite = useMutation({
    mutationFn: (body: z.output<typeof inviteSchema>) =>
      api.createInvitation({
        params: { storeId: store.id },
        body,
        idempotencyKey: ids.next(),
      }),
    meta: { failures: 'local' },
    onSuccess: async (invitation) => {
      toast({ title: t('invited', { email: invitation.email }), tone: 'success' });
      form.reset(defaults);
      onOpenChange(false);
      await queryClient.invalidateQueries({ queryKey: invitationsQuery(api, store.id).queryKey });
    },
    onError: (error) => {
      const reason = problemMeta(error, 'reason');
      if (reason === 'already_member' || reason === 'invitation_open') {
        form.setError('email', { type: reason }, { shouldFocus: true });
      } else if (problemCodeOf(error) === 'validation_error') {
        const rest = applyFieldIssues(error, form.setError, ['email', 'roleId']);
        if (rest.length > 0) form.setError('root', { message: describeFailure(error) });
      } else {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const rootError = form.formState.errors.root?.message;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (invite.isPending) return;
        if (!next) form.reset(defaults);
        onOpenChange(next);
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{t('inviteTitle', { storeName: store.name })}</DialogTitle>
          <DialogDescription>{t('inviteDescription')}</DialogDescription>
        </DialogHeader>
        {rootError === undefined ? null : <Banner tone="danger" title={rootError} />}
        <Form
          id={formId}
          form={form}
          describeError={describeError}
          onSubmit={(event) =>
            void form.handleSubmit((values) => {
              invite.mutate(values);
            })(event)
          }
        >
          <TextField name="email" label={t('email')} type="email" autoComplete="off" required />
          <SelectField
            name="roleId"
            label={t('role')}
            placeholder={t('chooseRole')}
            options={roles.map((role) => ({ value: role.id, label: role.name }))}
            description={t('roleHelp')}
          />
        </Form>
        <DialogFooter>
          <Button
            variant="secondary"
            disabled={invite.isPending}
            onClick={() => {
              form.reset(defaults);
              onOpenChange(false);
            }}
          >
            {t('cancel')}
          </Button>
          <Button type="submit" form={formId} disabled={invite.isPending}>
            {t('sendInvitation')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
