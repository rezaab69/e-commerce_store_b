import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';

import { safeRedirect } from '../session.ts';

/** Goes on after signing in, to where the person was going if that is a page of the admin. */
export function useEnterAdmin(): (path: string | undefined) => Promise<void> {
  const router = useRouter();
  return useCallback(
    async (path: string | undefined) => {
      // Nothing cached for an earlier session survives into this one.
      router.options.context.queryClient.clear();
      await router.navigate({ href: safeRedirect(path) ?? '/', replace: true });
    },
    [router],
  );
}
