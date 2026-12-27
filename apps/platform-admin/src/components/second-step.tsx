// The code of the second factor, which the console always asks for (security §13).
import { zodResolver } from '@hookform/resolvers/zod';
import { CodeRequest } from '@sb/contracts';
import { Banner, Button, Form, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { SESSION_KEY } from '../api.ts';
import { applyIssues, statusOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { SignInCard } from './sign-in-card.tsx';

export function SecondStep({ onExpired }: { readonly onExpired: () => void }): JSX.Element {
  const t = useTranslations('signIn');
  const router = useRouter();
  const { api, queryClient } = router.options.context;
  const describeError = useDescribeError();
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof CodeRequest>>({
    resolver: zodResolver(CodeRequest),
    defaultValues: { code: '' },
  });
  const complete = useMutation({
    mutationFn: (body: z.output<typeof CodeRequest>) => api.completeConsoleSignIn({ body }),
    onSuccess: async (session) => {
      queryClient.clear();
      queryClient.setQueryData(SESSION_KEY, session);
      await router.navigate({ to: '/', replace: true });
    },
    onError: (error) => {
      if (statusOf(error) === 401) onExpired();
      else if (!applyIssues(error, form.setError, ['code'])) {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const failure = form.formState.errors.root?.message;
  return (
    <SignInCard title={t('codeTitle')}>
      {failure === undefined ? null : <Banner tone="danger" title={failure} />}
      <Form
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            complete.mutate(values);
          })(event)
        }
      >
        <TextField
          name="code"
          label={t('code')}
          description={t('codeHelp')}
          autoComplete="one-time-code"
          spellCheck={false}
          required
        />
        <Button type="submit" disabled={complete.isPending}>
          {t('submit')}
        </Button>
      </Form>
    </SignInCard>
  );
}
