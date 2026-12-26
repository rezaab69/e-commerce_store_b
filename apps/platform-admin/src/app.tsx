import { DirectionProvider, ToastProvider } from '@sb/ui';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';
import { IntlProvider, useTranslations } from 'use-intl';

import messages from './messages/en.json';
import type { AppRouter } from './router.ts';

const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The console with its providers. Only the platform's own staff read it, in English. */
export function App({
  queryClient,
  router,
}: {
  readonly queryClient: QueryClient;
  readonly router: AppRouter;
}): JSX.Element {
  return (
    <IntlProvider locale="en" messages={messages} timeZone={TIME_ZONE}>
      <DirectionProvider dir="ltr">
        <QueryClientProvider client={queryClient}>
          <Toasts>
            <RouterProvider router={router} />
          </Toasts>
        </QueryClientProvider>
      </DirectionProvider>
    </IntlProvider>
  );
}

function Toasts({ children }: { readonly children: ReactNode }): JSX.Element {
  const t = useTranslations('toast');
  return (
    // Radix replaces {hotkey} in the region's name with the key that focuses it.
    <ToastProvider
      closeLabel={t('close')}
      regionLabel={t('region', { hotkey: '{hotkey}' })}
      toastLabel={t('label')}
    >
      {children}
    </ToastProvider>
  );
}
