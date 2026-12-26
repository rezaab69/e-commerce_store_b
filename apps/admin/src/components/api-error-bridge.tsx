import { useToast } from '@sb/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslations } from 'use-intl';

import { ME_QUERY_KEY } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import type { ApiErrorHandlers } from '../query-client.ts';

/** The pages that need no session: an ended session sends the user to one of them. */
const PUBLIC_PATHS: readonly string[] = [
  '/sign-in',
  '/sign-in/external',
  '/sign-up',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/accept-invitation',
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.includes(pathname);
}

/**
 * Handles what every screen shares (P1.8.6): when the session ends, the user signs in again and
 * comes back to where they were; a change that failed for a reason its screen does not show
 * (no connection, a server error, a rate limit, a missing permission) gets a toast.
 */
export function ApiErrorBridge({
  setHandlers,
}: {
  readonly setHandlers: (handlers: ApiErrorHandlers) => () => void;
}): null {
  const router = useRouter();
  const queryClient = useQueryClient();
  const toast = useToast();
  const t = useTranslations('admin.failures');
  const describeFailure = useDescribeFailure();

  useEffect(
    () =>
      setHandlers({
        sessionEnded: async () => {
          const { pathname, href } = router.state.location;
          // Nobody was signed in: the page that needs a session sends them to sign in itself.
          if (isPublicPath(pathname) || queryClient.getQueryData(ME_QUERY_KEY) === undefined) {
            return false;
          }
          await router.navigate({
            to: '/sign-in',
            search: { redirect: href, expired: true },
            replace: true,
          });
          return true;
        },
        changeFailed: (error) => {
          toast({ title: t('changeFailed'), description: describeFailure(error), tone: 'danger' });
        },
      }),
    [setHandlers, router, queryClient, toast, t, describeFailure],
  );
  return null;
}
