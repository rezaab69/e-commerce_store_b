import { Banner, LoadingState, Skeleton } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, useLocation, useRouter } from '@tanstack/react-router';
import { type JSX, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import { AuthCard } from '../../components/auth-layout.tsx';
import { problemCodeOf, useDescribeFailure } from '../../errors.ts';

/**
 * Where the platform console sends a member of the platform's staff who visits a store (P7.4.4). The
 * code is in the fragment, works once and within a minute.
 */
export const Route = createFileRoute('/_auth/support')({ component: SupportPage });

function SupportPage(): JSX.Element {
  const t = useTranslations('admin.support');
  const { api, queryClient } = Route.useRouteContext();
  const router = useRouter();
  const describeFailure = useDescribeFailure();
  const hash = useLocation({ select: (location) => location.hash });
  const [code] = useState(hash);

  const enter = useMutation({
    mutationFn: () => api.enterSupportSession({ body: { code } }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: async ({ storeId }) => {
      // Whoever was signed in here before is not any more.
      queryClient.clear();
      await router.navigate({ to: '/stores/$storeId', params: { storeId }, replace: true });
    },
  });

  // Once, also when React runs the effect twice; and the code does not stay in the address.
  const sentRef = useRef(false);
  const { mutate } = enter;
  useEffect(() => {
    if (code === '' || sentRef.current) return;
    sentRef.current = true;
    void router.navigate({ to: '/support', hash: '', replace: true });
    mutate();
  }, [code, mutate, router]);

  if (code === '') {
    return (
      <AuthCard title={t('endedTitle')}>
        <p className="text-sm">{t('endedDescription')}</p>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={t('title')}>
      {enter.isError ? (
        <Banner
          tone="danger"
          title={t('failedTitle')}
          description={
            problemCodeOf(enter.error) === 'unauthenticated'
              ? t('codeUsed')
              : describeFailure(enter.error)
          }
        />
      ) : (
        <LoadingState label={t('opening')}>
          <Skeleton className="h-10 w-full" />
        </LoadingState>
      )}
    </AuthCard>
  );
}
