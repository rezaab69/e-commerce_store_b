import { type UseMutationResult, useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';

import type { AdminApi } from '../api.ts';

/** Signing out (IDN-002): the session ends, and nothing of it stays in the browser's cache. */
export function useSignOut(api: AdminApi): UseMutationResult<unknown, Error, void> {
  const router = useRouter();
  return useMutation({
    mutationFn: () => api.signOut(),
    onSuccess: async () => {
      await router.navigate({ to: '/sign-in', search: { notice: 'signedOut' }, replace: true });
      router.options.context.queryClient.clear();
    },
  });
}
