import { zodResolver } from '@hookform/resolvers/zod';
import { NewPassword, PASSWORD_MIN_LENGTH } from '@sb/contracts';
import { Banner, Button, Form, TextField } from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate, useRouter } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { type AdminApi, ME_QUERY_KEY, meQuery } from '../../api.ts';
import { AuthCard } from '../../components/auth-layout.tsx';
import { LinkPending, useLinkToken } from '../../components/emailed-link.tsx';
import {
  applyFieldIssues,
  problemCodeOf,
  problemMeta,
  statusOf,
  useDescribeError,
  useDescribeFailure,
} from '../../errors.ts';

/** The page of the invitation email's link (IDN-004, J7): `/accept-invitation#token=…`. */
export const Route = createFileRoute('/_auth/accept-invitation')({
  component: AcceptInvitationPage,
});

type Preview = Awaited<ReturnType<AdminApi['previewInvitation']>>;

function AcceptInvitationPage(): JSX.Element {
  const t = useTranslations('admin.acceptInvitation');
  const { api } = Route.useRouteContext();
  const token = useLinkToken();
  const preview = useQuery({
    queryKey: ['invitation-preview', token] as const,
    queryFn: ({ signal }) => api.previewInvitation({ body: { token: token ?? '' } }, { signal }),
    enabled: token !== null,
    retry: false,
    meta: { session: 'optional' },
  });

  if (token === null || preview.isError) {
    return (
      <AuthCard title={t('invalidTitle')}>
        <Banner
          tone="danger"
          title={token === null || statusOf(preview.error) === 404 ? t('invalid') : t('failed')}
          description={t('askAgain')}
        />
      </AuthCard>
    );
  }
  if (preview.isPending) {
    return (
      <AuthCard title={t('loadingTitle')}>
        <LinkPending />
      </AuthCard>
    );
  }
  return <Invitation token={token} invitation={preview.data} />;
}

function Invitation({
  token,
  invitation,
}: {
  readonly token: string;
  readonly invitation: Preview;
}): JSX.Element {
  const t = useTranslations('admin.acceptInvitation');
  const title = t('title', { storeName: invitation.storeName });
  const description =
    invitation.inviterName === null
      ? t('descriptionAnonymous', { role: invitation.role.name })
      : t('description', { inviterName: invitation.inviterName, role: invitation.role.name });

  if (invitation.status === 'expired') {
    return (
      <AuthCard title={title}>
        <Banner tone="warning" title={t('expired')} description={t('askAgain')} />
      </AuthCard>
    );
  }
  return (
    <AuthCard title={title} description={description}>
      {invitation.hasAccount ? (
        <ExistingAccount token={token} invitation={invitation} />
      ) : (
        <NewAccount token={token} invitation={invitation} />
      )}
    </AuthCard>
  );
}

/** The failure of an acceptance, in the catalog's words. */
function useAcceptanceFailure(): (error: unknown) => string {
  const t = useTranslations('admin.acceptInvitation');
  const describeFailure = useDescribeFailure();
  return (error) => {
    const reason = problemMeta(error, 'reason');
    if (reason === 'expired') return t('expired');
    if (reason === 'email_mismatch') return t('emailMismatch');
    if (reason === 'account_exists') return t('accountExists');
    if (statusOf(error) === 404) return t('invalid');
    return describeFailure(error);
  };
}

const accountSchema = z.object({ name: z.string().trim().min(1).max(200), password: NewPassword });

/** The invited address has no account: create it, already verified, and join. */
function NewAccount({
  token,
  invitation,
}: {
  readonly token: string;
  readonly invitation: Preview;
}): JSX.Element {
  const t = useTranslations('admin.acceptInvitation');
  const { api } = Route.useRouteContext();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.acceptInvitation.errors');
  const describeAcceptance = useAcceptanceFailure();
  const form = useForm<z.input<typeof accountSchema>, unknown, z.output<typeof accountSchema>>({
    resolver: zodResolver(accountSchema),
    defaultValues: { name: '', password: '' },
  });
  const accept = useMutation({
    mutationFn: (account: z.output<typeof accountSchema>) =>
      api.acceptInvitation({ body: { token, account } }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: async ({ storeId }) => {
      await navigate({
        to: '/sign-in',
        search: {
          email: invitation.email,
          notice: 'accountCreated',
          redirect: `/stores/${storeId}`,
        },
      });
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'validation_error') {
        const rest = applyFieldIssues(error, form.setError, ['name', 'password']);
        if (rest.length === 0) return;
      }
      form.setError('root', { message: describeAcceptance(error) });
    },
  });
  const rootError = form.formState.errors.root?.message;
  return (
    <Form
      form={form}
      describeError={describeError}
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          accept.mutate(values);
        })(event)
      }
    >
      {rootError === undefined ? null : <Banner tone="danger" title={rootError} />}
      <p className="text-sm">{t('newAccount', { email: invitation.email })}</p>
      <TextField name="name" label={t('name')} autoComplete="name" required />
      <TextField
        name="password"
        label={t('password')}
        type="password"
        autoComplete="new-password"
        description={t('passwordHelp', { min: PASSWORD_MIN_LENGTH })}
        required
      />
      <Button type="submit" disabled={accept.isPending}>
        {t('acceptAndCreate')}
      </Button>
    </Form>
  );
}

/** The invited address has an account: accept while signed in to it. */
function ExistingAccount({
  token,
  invitation,
}: {
  readonly token: string;
  readonly invitation: Preview;
}): JSX.Element {
  const t = useTranslations('admin.acceptInvitation');
  const { api, queryClient } = Route.useRouteContext();
  const router = useRouter();
  const describeAcceptance = useAcceptanceFailure();
  const me = useQuery({ ...meQuery(api), retry: false, meta: { session: 'optional' } });
  const accept = useMutation({
    mutationFn: () => api.acceptInvitation({ body: { token } }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: async ({ storeId }) => {
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      await router.navigate({ to: '/stores/$storeId', params: { storeId } });
    },
  });
  const signOut = useMutation({
    mutationFn: () => api.signOut(),
    onSuccess: () => {
      queryClient.clear();
    },
  });

  if (me.isPending) return <LinkPending />;
  const signedInAs = me.data?.user.email;
  const here = `/accept-invitation#token=${encodeURIComponent(token)}`;

  if (signedInAs === undefined) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm">{t('signInFirst', { email: invitation.email })}</p>
        <Button asChild>
          <Link to="/sign-in" search={{ email: invitation.email, redirect: here }}>
            {t('signInToAccept')}
          </Link>
        </Button>
      </div>
    );
  }
  if (signedInAs.toLowerCase() !== invitation.email.toLowerCase()) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Banner tone="warning" title={t('otherAccount', { signedInAs, email: invitation.email })} />
        <Button
          variant="secondary"
          disabled={signOut.isPending}
          onClick={() => {
            signOut.mutate();
          }}
        >
          {t('signOut')}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      {accept.isError ? <Banner tone="danger" title={describeAcceptance(accept.error)} /> : null}
      <p className="text-sm">{t('signedInAs', { email: signedInAs })}</p>
      <Button
        disabled={accept.isPending}
        onClick={() => {
          accept.mutate();
        }}
      >
        {t('accept')}
      </Button>
    </div>
  );
}
