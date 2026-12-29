// The second step of signing in (P7.5.1): the code of the app, or a recovery code, after the password
// or the external provider was right.
import { zodResolver } from '@hookform/resolvers/zod';
import { CodeRequest } from '@sb/contracts';
import { Banner, Button, Form } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import type { AdminApi } from '../api.ts';
import { AuthCard } from '../components/auth-layout.tsx';
import {
  applyFieldIssues,
  isUnauthenticated,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';
import { CodeField } from './code-field.tsx';
import { PasskeySignInButton } from './passkey-sign-in.tsx';

export function SecondStep({
  api,
  onSignedIn,
  onStartAgain,
}: {
  readonly api: AdminApi;
  readonly onSignedIn: () => Promise<void>;
  /** Back to the first step: by choice, or because the ten minutes are over. */
  readonly onStartAgain: (expired: boolean) => void;
}): JSX.Element {
  const t = useTranslations('admin.secondStep');
  const describeError = useDescribeError('admin.secondStep.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof CodeRequest>>({
    resolver: zodResolver(CodeRequest),
    defaultValues: { code: '' },
  });
  const complete = useMutation({
    mutationFn: (body: z.output<typeof CodeRequest>) => api.completeSignIn({ body }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: onSignedIn,
    onError: (error) => {
      if (isUnauthenticated(error)) onStartAgain(true);
      else if (problemCodeOf(error) === 'validation_error') {
        applyFieldIssues(error, form.setError, ['code']);
      } else form.setError('root', { message: describeFailure(error) });
    },
  });
  const rootError = form.formState.errors.root?.message;
  return (
    <AuthCard
      title={t('title')}
      description={t('description')}
      footer={
        <button
          type="button"
          className="font-medium text-accent underline"
          onClick={() => {
            onStartAgain(false);
          }}
        >
          {t('startAgain')}
        </button>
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
            complete.mutate(values);
          })(event)
        }
      >
        <CodeField label={t('code')} description={t('codeHelp')} />
        <Button type="submit" disabled={complete.isPending} aria-busy={complete.isPending}>
          {t('submit')}
        </Button>
      </Form>
      <PasskeySignInButton
        api={api}
        onSignedIn={onSignedIn}
        onFailed={(message) => {
          form.setError('root', { message });
        }}
      />
    </AuthCard>
  );
}
