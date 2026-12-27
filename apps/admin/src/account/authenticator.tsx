// The authenticator app of an account and its recovery codes (P7.5.1; IDN-009): setting it up with a
// QR code, the codes to keep, and taking it away.
import { zodResolver } from '@hookform/resolvers/zod';
import { CodeRequest } from '@sb/contracts';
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
  LoadingState,
  Skeleton,
  useToast,
  Form,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { accountSecurityQuery, type AdminApi, type Answer, ME_QUERY_KEY } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { applyFieldIssues, useDescribeError, useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { FormDialog } from '../settings/settings-page.tsx';
import { CodeField } from './code-field.tsx';
import { QrCode } from './qr-code.tsx';
import { useAccountFormatters } from './use-account-formatters.ts';

interface OfApi {
  readonly api: AdminApi;
}

/** So few codes are left that new ones are worth making. */
const FEW_CODES = 3;

export function AuthenticatorSection({ api }: OfApi): JSX.Element {
  const t = useTranslations('admin.accountSecurity.authenticator');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const formatters = useAccountFormatters();
  const security = useQuery(accountSecurityQuery(api));
  const [enrollment, setEnrollment] = useState<Answer<'enrollMfa'> | null>(null);
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [removing, setRemoving] = useState(false);

  // What `GET /me` says of stores that need a second factor changes with it.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['account'] }),
      queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY }),
    ]);
  const failed = (error: unknown) => {
    toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
  };
  const enroll = useMutation({
    mutationFn: () => api.enrollMfa(),
    meta: { failures: 'local' },
    onSuccess: setEnrollment,
    onError: failed,
  });
  const replace = useMutation({
    mutationFn: () => api.replaceRecoveryCodes(),
    meta: { failures: 'local' },
    onSuccess: async ({ recoveryCodes }) => {
      setCodes(recoveryCodes);
      await refresh();
    },
    onError: failed,
  });
  const remove = useMutation({
    mutationFn: () => api.disableMfa(),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setRemoving(false);
      await refresh();
      toast({ title: t('removed') });
    },
    onError: (error) => {
      setRemoving(false);
      failed(error);
    },
  });

  const mfa = security.data?.mfa;
  return (
    <Section
      title={t('title')}
      description={t('description')}
      actions={
        mfa === undefined ? null : (
          <Badge tone={mfa.enabledAt === null ? 'neutral' : 'success'}>
            {t(mfa.enabledAt === null ? 'off' : 'on')}
          </Badge>
        )
      }
    >
      {security.isError ? (
        <ListFailed error={security.error} retry={() => void security.refetch()} />
      ) : mfa === undefined ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      ) : mfa.enabledAt === null ? (
        <div>
          <Button
            disabled={enroll.isPending}
            onClick={() => {
              enroll.mutate();
            }}
          >
            {t('setUp')}
          </Button>
        </div>
      ) : (
        <>
          <p className="text-sm">
            {t('since', { date: formatters.date(new Date(mfa.enabledAt), 'long') })}
          </p>
          {mfa.recoveryCodesLeft <= FEW_CODES ? (
            <Banner
              tone="warning"
              title={t('fewCodes', { count: mfa.recoveryCodesLeft })}
              description={t('fewCodesDescription')}
            />
          ) : (
            <p className="text-sm">{t('codesLeft', { count: mfa.recoveryCodesLeft })}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={replace.isPending}
              onClick={() => {
                replace.mutate();
              }}
            >
              {t('newCodes')}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setRemoving(true);
              }}
            >
              {t('remove')}
            </Button>
          </div>
        </>
      )}
      {enrollment === null ? null : (
        <EnrollDialog
          api={api}
          enrollment={enrollment}
          onClose={() => {
            setEnrollment(null);
          }}
          onEnrolled={async (recoveryCodes) => {
            setEnrollment(null);
            setCodes(recoveryCodes);
            await refresh();
          }}
        />
      )}
      {codes === null ? null : (
        <CodesDialog
          codes={codes}
          onClose={() => {
            setCodes(null);
          }}
        />
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={t('removeTitle')}
        description={t('removeDescription')}
        confirmLabel={t('remove')}
        cancelLabel={t('cancel')}
        closeLabel={t('close')}
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </Section>
  );
}

function EnrollDialog({
  api,
  enrollment,
  onClose,
  onEnrolled,
}: OfApi & {
  readonly enrollment: Answer<'enrollMfa'>;
  readonly onClose: () => void;
  readonly onEnrolled: (recoveryCodes: readonly string[]) => Promise<void>;
}): JSX.Element {
  const t = useTranslations('admin.accountSecurity.enroll');
  const formId = useId();
  const describeError = useDescribeError('admin.accountSecurity.enroll.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof CodeRequest>>({
    resolver: zodResolver(CodeRequest),
    defaultValues: { code: '' },
  });
  const confirm = useMutation({
    mutationFn: (body: z.output<typeof CodeRequest>) => api.confirmMfa({ body }),
    meta: { failures: 'local' },
    onSuccess: ({ recoveryCodes }) => onEnrolled(recoveryCodes),
    onError: (error) => {
      applyFieldIssues(error, form.setError, ['code']);
      if (form.getFieldState('code').error === undefined) {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  return (
    <FormDialog
      title={t('title')}
      description={t('description')}
      error={form.formState.errors.root?.message}
      formId={formId}
      saving={confirm.isPending}
      saveLabel={t('confirm')}
      cancelLabel={t('cancel')}
      onClose={onClose}
    >
      <div className="flex flex-col items-center gap-3">
        <QrCode value={enrollment.uri} label={t('qrCode')} />
        <p className="text-sm">{t('byHand')}</p>
        <code dir="ltr" className="text-sm font-semibold break-all">
          {enrollment.secret.replace(/(.{4})(?=.)/g, '$1 ')}
        </code>
      </div>
      <Form
        id={formId}
        form={form}
        describeError={describeError}
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            confirm.mutate(values);
          })(event)
        }
      >
        <CodeField label={t('code')} />
      </Form>
    </FormDialog>
  );
}

function CodesDialog({
  codes,
  onClose,
}: {
  readonly codes: readonly string[];
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.accountSecurity.codes');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        closeLabel={tDialog('close')}
        // They are shown this once: a click beside the dialog must not lose them.
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <ul dir="ltr" className="grid grid-cols-2 gap-2 rounded-md bg-surface-sunken p-4">
          {codes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button
            variant="secondary"
            onClick={() => {
              navigator.clipboard.writeText(codes.join('\n')).then(
                () => {
                  toast({ title: t('copied'), tone: 'success' });
                },
                () => {
                  toast({ title: t('notCopied'), tone: 'danger' });
                },
              );
            }}
          >
            {t('copy')}
          </Button>
          <Button onClick={onClose}>{t('saved')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
