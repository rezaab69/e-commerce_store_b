import { zodResolver } from '@hookform/resolvers/zod';
import { ReauthenticateRequest } from '@sb/contracts';
import { Button, Form, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { type JSX, useId } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import type { AdminApi } from '../api.ts';
import {
  applyFieldIssues,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';
import { FormDialog } from '../settings/settings-page.tsx';
import type { Proof } from '../step-up.ts';
import { CodeField } from './code-field.tsx';
import { gaveUp, offersPasskeys, provePasskey } from './passkey-browser.ts';

const { password, code } = ReauthenticateRequest.shape;

const schemas = {
  password: z.object({ password: password.unwrap() }),
  code: z.object({ code: code.unwrap() }),
};

type Values = Partial<Record<Proof, string>>;

/** The password or the code again, before something sensitive (P7.5.1). */
export function StepUpDialog({
  api,
  proof,
  onDone,
}: {
  readonly api: AdminApi;
  readonly proof: Proof;
  readonly onDone: (proven: boolean) => void;
}): JSX.Element {
  const t = useTranslations('admin.stepUp');
  const passkeyText = useTranslations('admin.passkeys');
  const formId = useId();
  const describeError = useDescribeError('admin.stepUp.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<Values>({
    // Verified boundary: the form holds the one field that its schema has.
    resolver: zodResolver(schemas[proof] as z.ZodType<Values, Values>),
    defaultValues: { [proof]: '' },
  });
  const confirm = useMutation({
    mutationFn: (body: Values) => api.reauthenticate({ body }),
    meta: { failures: 'local' },
    onSuccess: () => {
      onDone(true);
    },
    onError: (error) => {
      const before = form.getValues(proof);
      applyFieldIssues(error, form.setError, [proof]);
      if (form.getFieldState(proof).error === undefined && before !== undefined) {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  const withPasskey = useMutation({
    mutationFn: async () => api.reauthenticate({ body: { passkey: await provePasskey(api) } }),
    meta: { failures: 'local' },
    onSuccess: () => {
      onDone(true);
    },
    onError: (error) => {
      if (gaveUp(error)) return;
      form.setError('root', {
        message:
          problemCodeOf(error) === 'validation_error'
            ? passkeyText('notYours')
            : describeFailure(error),
      });
    },
  });
  return (
    <FormDialog
      title={t('title')}
      description={t(proof === 'code' ? 'withCode' : 'withPassword')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={confirm.isPending}
      saveLabel={t('confirm')}
      cancelLabel={t('cancel')}
      onClose={() => {
        onDone(false);
      }}
    >
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) => {
          // The dialog may be opened from a form, whose submission this is not.
          event.stopPropagation();
          void form.handleSubmit((values) => {
            confirm.mutate(values);
          })(event);
        }}
      >
        {proof === 'code' ? (
          <CodeField label={t('code')} description={t('codeHelp')} />
        ) : (
          <TextField
            name="password"
            label={t('password')}
            type="password"
            autoComplete="current-password"
            required
          />
        )}
      </Form>
      {offersPasskeys() ? (
        <Button
          variant="secondary"
          disabled={withPasskey.isPending}
          onClick={() => {
            withPasskey.mutate();
          }}
        >
          {passkeyText('confirm')}
        </Button>
      ) : null}
    </FormDialog>
  );
}
