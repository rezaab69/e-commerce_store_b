import { zodResolver } from '@hookform/resolvers/zod';
import { PASSWORD_MIN_LENGTH, SignUpRequest } from '@sb/contracts';
import { Banner, Button, Form, TextField, useToast } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { MailCheckIcon } from 'lucide-react';
import { type JSX, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';
import type { z } from 'zod';

import { LegalLink } from '../../legal/legal-link.tsx';
import { AuthCard } from '../../components/auth-layout.tsx';
import {
  applyFieldIssues,
  problemCodeOf,
  problemMeta,
  useDescribeError,
  useDescribeFailure,
} from '../../errors.ts';

export const Route = createFileRoute('/_auth/sign-up')({ component: SignUpPage });

const schema = SignUpRequest.omit({ locale: true });

type Values = z.input<typeof schema>;

/** Sign-up (IDN-001, J1): the account and its organization, then a link to verify the email. */
function SignUpPage(): JSX.Element {
  const t = useTranslations('admin.signUp');
  const locale = useLocale();
  const { api } = Route.useRouteContext();
  useEffect(() => {
    // A step of the platform's funnel (P7.9.2), and nothing about who it was.
    api.recordFunnelStep({ body: { step: 'sign_up_opened' } }).catch(() => undefined);
  }, [api]);
  const describeError = useDescribeError('admin.signUp.errors');
  const describeFailure = useDescribeFailure();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [uninvited, setUninvited] = useState<string | null>(null);
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const rootError = form.formState.errors.root?.message;

  const signUp = useMutation({
    mutationFn: (body: z.output<typeof schema>) => api.signUp({ body: { ...body, locale } }),
    meta: { failures: 'local' },
    onSuccess: (_result, body) => {
      setSentTo(body.email);
    },
    onError: (error, body) => {
      if (problemMeta(error, 'reason') === 'by_invitation') {
        setUninvited(body.email);
      } else if (problemCodeOf(error) === 'validation_error') {
        applyFieldIssues(error, form.setError, ['name', 'email', 'password']);
      } else {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });

  if (sentTo !== null) return <CheckEmail email={sentTo} />;
  if (uninvited !== null) return <JoinWaitlist email={uninvited} />;

  return (
    <AuthCard
      title={t('title')}
      description={t('description')}
      footer={
        <p>
          {t.rich('haveAccount', {
            link: (chunks) => (
              <Link to="/sign-in" className="font-medium text-accent underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      }
    >
      {rootError === undefined ? null : (
        <Banner tone="danger" title={t('failedTitle')} description={rootError} />
      )}
      <Form
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            signUp.mutate(values);
          })(event)
        }
      >
        <TextField name="name" label={t('name')} autoComplete="name" required />
        <TextField name="email" label={t('email')} type="email" autoComplete="email" required />
        <TextField
          name="password"
          label={t('password')}
          type="password"
          autoComplete="new-password"
          description={t('passwordHelp', { min: PASSWORD_MIN_LENGTH })}
          required
        />
        <Button type="submit" disabled={signUp.isPending} aria-busy={signUp.isPending}>
          {t('submit')}
        </Button>
        <p className="text-sm text-fg-muted">
          {t.rich('legal', {
            terms: (chunks) => <LegalLink document="terms">{chunks}</LegalLink>,
            privacy: (chunks) => <LegalLink document="privacy">{chunks}</LegalLink>,
          })}
        </p>
      </Form>
    </AuthCard>
  );
}

/** While the platform opens by steps (P7.10.2): the address they gave, on the waiting list. */
function JoinWaitlist({ email }: { readonly email: string }): JSX.Element {
  const t = useTranslations('admin.signUp.waitlist');
  const locale = useLocale();
  const { api } = Route.useRouteContext();
  const describeFailure = useDescribeFailure();
  const join = useMutation({
    mutationFn: () => api.joinWaitlist({ body: { email, locale } }),
    meta: { failures: 'local' },
  });
  if (join.isSuccess) {
    return (
      <AuthCard title={t('joinedTitle')}>
        <p role="status">{t('joinedDescription', { email })}</p>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t('title')} description={t('description')}>
      {join.isError ? <Banner tone="danger" title={describeFailure(join.error)} /> : null}
      <p>
        <bdi>{email}</bdi>
      </p>
      <Button
        disabled={join.isPending}
        aria-busy={join.isPending}
        onClick={() => {
          join.mutate();
        }}
      >
        {t('submit')}
      </Button>
    </AuthCard>
  );
}

/** After sign-up: the link is on its way; it can be sent again. */
function CheckEmail({ email }: { readonly email: string }): JSX.Element {
  const t = useTranslations('admin.signUp');
  const { api } = Route.useRouteContext();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const resend = useMutation({
    mutationFn: () => api.resendVerificationEmail({ body: { email } }),
    meta: { failures: 'local' },
    onSuccess: () => {
      toast({ title: t('resent'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('resendFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <AuthCard title={t('checkEmailTitle')}>
      <div className="flex flex-col items-start gap-3">
        <MailCheckIcon aria-hidden className="size-8 text-fg-muted" />
        <p>{t('checkEmailDescription', { email })}</p>
        <Button
          variant="secondary"
          disabled={resend.isPending}
          onClick={() => {
            resend.mutate();
          }}
        >
          {t('resend')}
        </Button>
      </div>
    </AuthCard>
  );
}
