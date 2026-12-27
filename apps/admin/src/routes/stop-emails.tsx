import { Banner, Button } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, useLocation } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { AuthCard, AuthFrame } from '../components/auth-layout.tsx';
import { useDescribeFailure } from '../errors.ts';

/**
 * Where the link at the end of an onboarding email leads (P7.9.2), signed in or not. The token is in
 * the fragment, and it takes a press of the button: programs that follow links stop nothing.
 */
export const Route = createFileRoute('/stop-emails')({ component: StopEmailsPage });

function StopEmailsPage(): JSX.Element {
  const t = useTranslations('admin.stopEmails');
  const { api } = Route.useRouteContext();
  const token = useLocation({ select: ({ hash }) => hash.replace(/^#/, '') });
  const describeFailure = useDescribeFailure();
  const stop = useMutation({
    mutationFn: () => api.stopOnboardingEmails({ body: { token } }),
    meta: { failures: 'local' },
  });
  return (
    <AuthFrame>
      <AuthCard title={t(stop.isSuccess ? 'done' : 'title')} description={t('description')}>
        {stop.isError ? <Banner tone="danger" title={describeFailure(stop.error)} /> : null}
        {token === '' ? <Banner tone="warning" title={t('incomplete')} /> : null}
        {stop.isSuccess ? null : (
          <Button
            disabled={stop.isPending || token === ''}
            onClick={() => {
              stop.mutate();
            }}
          >
            {t('stop')}
          </Button>
        )}
      </AuthCard>
    </AuthFrame>
  );
}
