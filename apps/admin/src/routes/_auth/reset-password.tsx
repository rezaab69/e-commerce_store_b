import { zodResolver } from '@hookform/resolvers/zod';
import { PASSWORD_MIN_LENGTH, ResetPasswordRequest } from '@sb/contracts';
import { Banner, Button, Form, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { AuthCard } from '../../components/auth-layout.tsx';
import { useLinkToken } from '../../components/emailed-link.tsx';
import {
  applyFieldIssues,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../../errors.ts';

/** The page of the reset email's link (IDN-003): `/reset-password#token=…`. */
export const Route = createFileRoute('/_auth/reset-password')({ component: ResetPasswordPage });

const schema = ResetPasswordRequest.pick({ password: true });

function ResetPasswordPage(): JSX.Element {
  const t = useTranslations('admin.resetPassword');
  const { api, queryClient } = Route.useRouteContext();
  const navigate = useNavigate();
  const token = useLinkToken();
  const describeError = useDescribeError('admin.resetPassword.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { password: '' },
  });
  const reset = useMutation({
    mutationFn: ({ password }: z.output<typeof schema>) =>
      api.resetPassword({ body: { token: token ?? '', password } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      // Resetting ends every session (IDN-003).
      queryClient.clear();
      await navigate({ to: '/sign-in', search: { notice: 'passwordReset' }, replace: true });
    },
    onError: (error) => {
      if (problemCodeOf(error) !== 'validation_error') {
        form.setError('root', { message: describeFailure(error) });
        return;
      }
      const rest = applyFieldIssues(error, form.setError, ['password']);
      if (rest.length > 0) form.setError('root', { message: t('invalid') });
    },
  });
  const rootError = form.formState.errors.root?.message;

  // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- checks that the link carries a token; compares with no secret
  if (token === null) {
    return (
      <AuthCard title={t('title')}>
        <Banner tone="danger" title={t('incomplete')} description={t('requestNew')} />
        <Button asChild variant="secondary">
          <Link to="/forgot-password">{t('requestLink')}</Link>
        </Button>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t('title')} description={t('description')}>
      {rootError === undefined ? null : (
        <Banner
          tone="danger"
          title={rootError}
          action={
            <Link to="/forgot-password" className="text-sm text-accent underline">
              {t('requestLink')}
            </Link>
          }
        />
      )}
      <Form
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            reset.mutate(values);
          })(event)
        }
      >
        <TextField
          name="password"
          label={t('password')}
          type="password"
          autoComplete="new-password"
          description={t('passwordHelp', { min: PASSWORD_MIN_LENGTH })}
          required
        />
        <Button type="submit" disabled={reset.isPending}>
          {t('submit')}
        </Button>
      </Form>
    </AuthCard>
  );
}
