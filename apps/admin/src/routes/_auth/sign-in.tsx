import { zodResolver } from '@hookform/resolvers/zod';
import { SignInRequest } from '@sb/contracts';
import { Banner, Button, Form, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useRouter } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { AuthCard } from '../../components/auth-layout.tsx';
import {
  applyFieldIssues,
  problemCodeOf,
  statusOf,
  useDescribeError,
  useDescribeFailure,
} from '../../errors.ts';
import { safeRedirect, signInSearch } from '../../session.ts';

export const Route = createFileRoute('/_auth/sign-in')({
  validateSearch: signInSearch,
  component: SignInPage,
});

const schema = SignInRequest.pick({ email: true, password: true });

type Values = z.input<typeof schema>;

function SignInPage(): JSX.Element {
  const t = useTranslations('admin.signIn');
  const { api, queryClient } = Route.useRouteContext();
  const search = Route.useSearch();
  const router = useRouter();
  const describeError = useDescribeError('admin.signIn.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: search.email ?? '', password: '' },
  });
  const rootError = form.formState.errors.root?.message;

  const signIn = useMutation({
    mutationFn: (body: z.output<typeof schema>) => api.signIn({ body }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: async () => {
      // Nothing cached for an earlier session survives into this one.
      queryClient.clear();
      await router.navigate({ href: safeRedirect(search.redirect) ?? '/', replace: true });
    },
    onError: (error) => {
      const code = problemCodeOf(error);
      if (statusOf(error) === 401) {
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
    </AuthCard>
  );
}
