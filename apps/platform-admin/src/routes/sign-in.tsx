import { zodResolver } from '@hookform/resolvers/zod';
import { signInToConsole } from '@sb/contracts';
import { Banner, Button, Form, TextField } from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { SecondStep } from '../components/second-step.tsx';
import { SignInCard } from '../components/sign-in-card.tsx';
import { applyIssues, statusOf, useDescribeError, useDescribeFailure } from '../errors.ts';

export const Route = createFileRoute('/sign-in')({
  validateSearch: z.object({ ended: z.boolean().optional().catch(undefined) }),
  component: SignInPage,
});

const schema = signInToConsole.body;
type Values = z.input<typeof schema>;

function SignInPage(): JSX.Element {
  const t = useTranslations('signIn');
  const { api } = Route.useRouteContext();
  const { ended } = Route.useSearch();
  const describeError = useDescribeError();
  const describeFailure = useDescribeFailure();
  const [step, setStep] = useState<'password' | 'code' | 'expired'>('password');
  const form = useForm<Values, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });
  const provider = useQuery({
    queryKey: ['sign-in-provider'],
    queryFn: () => api.getConsoleSignInProvider(),
  }).data?.provider;
  const signIn = useMutation({
    mutationFn: (body: z.output<typeof schema>) => api.signInToConsole({ body }),
    onSuccess: () => {
      setStep('code');
    },
    onError: (error) => {
      if (statusOf(error) === 401) form.setError('root', { message: t('refused') });
      else if (!applyIssues(error, form.setError, ['email', 'password'])) {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const leave = useMutation({
    mutationFn: () => api.startConsoleExternalSignIn(),
    onSuccess: ({ redirectUrl }) => {
      window.location.assign(redirectUrl);
    },
    onError: (error) => {
      form.setError('root', { message: describeFailure(error) });
    },
  });

  if (step === 'code') {
    return (
      <SecondStep
        onExpired={() => {
          form.reset();
          setStep('expired');
        }}
      />
    );
  }
  const failure = form.formState.errors.root?.message;
  return (
    <SignInCard title={t('title')}>
      {ended === true || step === 'expired' ? <Banner tone="warning" title={t('ended')} /> : null}
      {failure === undefined ? null : <Banner tone="danger" title={failure} />}
      <Form
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            signIn.mutate(values);
          })(event)
        }
      >
        <TextField name="email" type="email" label={t('email')} autoComplete="username" required />
        <TextField
          name="password"
          type="password"
          label={t('password')}
          autoComplete="current-password"
          required
        />
        <Button type="submit" disabled={signIn.isPending}>
          {t('next')}
        </Button>
      </Form>
      {(provider ?? null) === null ? null : (
        <Button
          variant="secondary"
          disabled={leave.isPending}
          onClick={() => {
            leave.mutate();
          }}
        >
          {t('withProvider', { name: provider?.name ?? '' })}
        </Button>
      )}
    </SignInCard>
  );
}
