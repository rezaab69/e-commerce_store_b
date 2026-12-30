import { Button } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import { statusOf, useDescribeFailure } from '../errors.ts';
import { gaveUp, offersPasskeys, provePasskey } from './passkey-browser.ts';

/** In place of the password, and of the code after it (P8.7.2). */
export function PasskeySignInButton({
  api,
  onSignedIn,
  onFailed,
}: {
  readonly api: AdminApi;
  readonly onSignedIn: () => Promise<void>;
  readonly onFailed: (message: string) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.passkeys');
  const describeFailure = useDescribeFailure();
  const signIn = useMutation({
    mutationFn: async () => api.signInWithPasskey({ body: await provePasskey(api) }),
    meta: { session: 'optional', failures: 'local' },
    onSuccess: onSignedIn,
    onError: (error) => {
      if (gaveUp(error)) return;
      onFailed(statusOf(error) === 401 ? t('refused') : describeFailure(error));
    },
  });
  if (!offersPasskeys()) return null;
  return (
    <Button
      variant="secondary"
      disabled={signIn.isPending}
      aria-busy={signIn.isPending}
      onClick={() => {
        signIn.mutate();
      }}
    >
      {t('signIn')}
    </Button>
  );
}
