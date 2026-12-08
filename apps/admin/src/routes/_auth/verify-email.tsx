import { Banner, Button } from '@sb/ui';
import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { AuthCard } from '../../components/auth-layout.tsx';
import {
  LinkPending,
  RequestNewLink,
  useLinkToken,
  useTokenOnce,
} from '../../components/emailed-link.tsx';

/** The page of the verification email's link (IDN-001): `/verify-email#token=…`. */
export const Route = createFileRoute('/_auth/verify-email')({ component: VerifyEmailPage });

function VerifyEmailPage(): JSX.Element {
  const t = useTranslations('admin.verifyEmail');
  const { api } = Route.useRouteContext();
  const token = useLinkToken();
  const verification = useTokenOnce('verify-email', token, (value) =>
    api.verifyEmail({ body: { token: value } }),
  );

  if (token !== null && verification.isPending) {
    return (
      <AuthCard title={t('verifyingTitle')}>
        <LinkPending />
      </AuthCard>
    );
  }
  if (verification.isSuccess) {
    return (
      <AuthCard title={t('doneTitle')} description={t('doneDescription')}>
        <Button asChild>
          <Link to="/sign-in" search={{ notice: 'verified' }}>
            {t('continue')}
          </Link>
        </Button>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t('failedTitle')}>
      <Banner
        tone="danger"
        title={token === null ? t('incomplete') : t('invalid')}
        description={t('requestNew')}
      />
      <RequestNewLink
        submitLabel={t('resend')}
        send={(email) => api.resendVerificationEmail({ body: { email } })}
      />
    </AuthCard>
  );
}
