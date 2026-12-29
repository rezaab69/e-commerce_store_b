import { zodResolver } from '@hookform/resolvers/zod';
import { SignInRequest } from '@sb/contracts';
import { Banner, Button, Form, TextField } from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { PasskeySignInButton } from '../../account/passkey-sign-in.tsx';
import { SecondStep } from '../../account/second-step.tsx';
import { useEnterAdmin } from '../../account/use-enter-admin.ts';
import { externalSignInQuery } from '../../api.ts';
import { AuthCard } from '../../components/auth-layout.tsx';
import {
  applyFieldIssues,
  problemCodeOf,
  statusOf,
  useDescribeError,
  useDescribeFailure,
} from '../../errors.ts';
import { keepExternalReturn, safeRedirect, signInSearch } from '../../session.ts';

export const Route = createFileRoute('/_auth/sign-in')({
  validateSearch: signInSearch,
  component: SignInPage,
});

const schema = SignInRequest.pick({ email: true, password: true });

type Values = z.input<typeof schema>;

function SignInPage(): JSX.Element {
  const t = useTranslations('admin.signIn');
  const { api } = Route.useRouteContext();
  const search = Route.useSearch();
  const describeError = useDescribeError('admin.signIn.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: search.email ?? '', password: '' },
  });
  const [secondStep, setSecondStep] = useState(false);
  const provider = useQuery(externalSignInQuery(api)).data?.provider ?? null;
  const rootError = form.formState.errors.root?.message;

  const enter = useEnterAdmin();
  const goOn = () => enter(search.redirect);
  const signIn = useMutation({
    mutationFn: (body: z.output<typeof schema>) => api.signIn({ body }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: goOn,
    onError: (error) => {
      const code = problemCodeOf(error);
      if (code === 'mfa_required') {
        setSecondStep(true);
      } else if (statusOf(error) === 401) {
        form.setError('root', { message: t('invalidCredentials') });
        form.setFocus('password');
      } else if (code === 'validation_error') {
        const rest = applyFieldIssues(error, form.setError, ['email', 'password']);
        if (rest.some(({ code: issue }) => issue === 'challenge_required')) {
          form.setError('root', { message: t('challengeRequired') });
        }
      } else {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });

  const leave = useMutation({
    mutationFn: () => api.startExternalSignIn(),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: ({ redirectUrl }) => {
      keepExternalReturn(safeRedirect(search.redirect));
      window.location.assign(redirectUrl);
    },
    onError: (error) => {
      form.setError('root', {
        message:
          problemCodeOf(error) === 'provider_unavailable'
            ? t('providerUnreachable', { name: provider?.name ?? '' })
            : describeFailure(error),
      });
    },
  });

  if (secondStep) {
    return (
      <SecondStep
        api={api}
        onSignedIn={goOn}
        onStartAgain={(expired) => {
          form.reset({ email: form.getValues('email'), password: '' });
          if (expired) form.setError('root', { message: t('codeExpired') });
          setSecondStep(false);
        }}
      />
    );
  }
  return (
    <AuthCard
      title={t('title')}
      footer={
        <p>
          {t.rich('noAccount', {
            link: (chunks) => (
              <Link to="/sign-up" className="font-medium text-accent underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      }
    >
      {search.expired === true ? (
        <Banner tone="warning" title={t('expiredTitle')} description={t('expiredDescription')} />
      ) : null}
      {search.notice === undefined ? null : <Banner title={t(`notices.${search.notice}`)} />}
      {rootError === undefined ? null : (
        <Banner tone="danger" title={t('failedTitle')} description={rootError} />
      )}
      <Form
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            signIn.mutate(values);
          })(event)
        }
      >
        <TextField name="email" label={t('email')} type="email" autoComplete="username" required />
        <TextField
          name="password"
          label={t('password')}
          type="password"
          autoComplete="current-password"
          required
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/forgot-password" className="text-sm text-accent underline">
            {t('forgotPassword')}
          </Link>
          <Button type="submit" disabled={signIn.isPending} aria-busy={signIn.isPending}>
            {t('submit')}
          </Button>
        </div>
      </Form>
      <PasskeySignInButton
        api={api}
        onSignedIn={goOn}
        onFailed={(message) => {
          form.setError('root', { message });
        }}
      />
      {provider === null ? null : (
        <Button
          variant="secondary"
          disabled={leave.isPending}
          onClick={() => {
            leave.mutate();
          }}
        >
          {t('withProvider', { name: provider.name })}
        </Button>
      )}
    </AuthCard>
  );
}
