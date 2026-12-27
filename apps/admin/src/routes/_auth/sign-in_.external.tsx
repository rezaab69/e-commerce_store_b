import { Banner, Button, LoadingState, Skeleton } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link, useRouter } from '@tanstack/react-router';
import { type JSX, useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { SecondStep } from '../../account/second-step.tsx';
import { useEnterAdmin } from '../../account/use-enter-admin.ts';
import { AuthCard } from '../../components/auth-layout.tsx';
import { problemCodeOf, problemMeta, useDescribeFailure } from '../../errors.ts';
import { takeExternalReturn } from '../../session.ts';

/** The router reads a value of digits as a number. */
const Text = z.union([z.string(), z.number()]).transform(String).optional().catch(undefined);

/** Where the external identity provider sends the browser back to (P7.5.3). */
export const Route = createFileRoute('/_auth/sign-in_/external')({
  validateSearch: z.object({ code: Text, state: Text, error: Text }),
  component: ExternalSignInPage,
});

function ExternalSignInPage(): JSX.Element {
  const t = useTranslations('admin.externalSignIn');
  const { api } = Route.useRouteContext();
  const { code, state } = Route.useSearch();
  const router = useRouter();
  const describeFailure = useDescribeFailure();
  const answered = code !== undefined && state !== undefined;

  const enter = useEnterAdmin();
  const goOn = () => enter(takeExternalReturn());
  const complete = useMutation({
    mutationFn: (body: { code: string; state: string }) => api.completeExternalSignIn({ body }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: goOn,
  });

  // The code works once, so it is sent once, also when React runs the effect twice.
  const sentRef = useRef(false);
  const { mutate } = complete;
  useEffect(() => {
    if (!answered || sentRef.current) return;
    sentRef.current = true;
    mutate({ code, state });
  }, [answered, code, state, mutate]);

  if (problemCodeOf(complete.error) === 'mfa_required') {
    return (
      <SecondStep
        api={api}
        onSignedIn={goOn}
        onStartAgain={(expired) => {
          void router.navigate({
            to: '/sign-in',
            search: expired ? { notice: 'codeExpired' } : {},
            replace: true,
          });
        }}
      />
    );
  }
  if (answered && !complete.isError) {
    return (
      <AuthCard title={t('title')}>
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      </AuthCard>
    );
  }
  const reason = !answered
    ? t('refused')
    : problemMeta(complete.error, 'reason') === 'email_not_verified'
      ? t('emailNotVerified')
      : problemMeta(complete.error, 'reason') === 'by_invitation'
        ? t('byInvitation')
        : problemCodeOf(complete.error) === 'validation_error'
          ? t('expired')
          : problemCodeOf(complete.error) === 'provider_unavailable'
            ? t('unreachable')
            : describeFailure(complete.error);
  return (
    <AuthCard title={t('title')}>
      <Banner tone="danger" title={t('failedTitle')} description={reason} />
      <Button asChild>
        <Link to="/sign-in">{t('back')}</Link>
      </Button>
    </AuthCard>
  );
}
