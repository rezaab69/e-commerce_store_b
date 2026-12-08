import { createFileRoute, Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { AuthCard } from '../../components/auth-layout.tsx';
import { RequestNewLink } from '../../components/emailed-link.tsx';

/** Asks for a password-reset link (IDN-003); the answer never says whether the address has an account. */
export const Route = createFileRoute('/_auth/forgot-password')({ component: ForgotPasswordPage });

function ForgotPasswordPage(): JSX.Element {
  const t = useTranslations('admin.forgotPassword');
  const { api } = Route.useRouteContext();
  return (
    <AuthCard
      title={t('title')}
      description={t('description')}
      footer={
        <Link to="/sign-in" className="text-accent underline">
          {t('backToSignIn')}
        </Link>
      }
    >
      <RequestNewLink
        submitLabel={t('submit')}
        send={(email) => api.requestPasswordReset({ body: { email } })}
      />
    </AuthCard>
  );
}
