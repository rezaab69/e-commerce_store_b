// The banner of a visit of platform staff (P7.4.4; PLT-002): on every page of the admin for as long
// as the visit lasts, with whether it may change anything, when it ends, and the way out.
import { Button } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { LifeBuoyIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { useAccountFormatters } from '../account/use-account-formatters.ts';
import type { AdminApi, Me } from '../api.ts';

export function SupportVisit({
  api,
  support,
  storeName,
}: {
  readonly api: AdminApi;
  readonly support: NonNullable<Me['support']>;
  readonly storeName: string;
}): JSX.Element {
  const t = useTranslations('admin.support');
  const formatters = useAccountFormatters();
  const router = useRouter();
  const end = useMutation({
    // The visit ends with its session.
    mutationFn: () => api.signOut(),
    onSuccess: async () => {
      await router.navigate({ to: '/support', replace: true });
      router.options.context.queryClient.clear();
    },
  });
  return (
    <section
      aria-label={t('visit')}
      className="flex flex-wrap items-center gap-3 sticky top-0 z-40 border-b-2 border-warning bg-surface-raised px-4 py-2 text-sm text-fg"
    >
      <LifeBuoyIcon aria-hidden className="size-4 shrink-0" />
      <p className="flex-1">
        <strong>{t('visiting', { store: storeName })}</strong>{' '}
        {support.elevated ? t('mayChange') : t('looksOnly')}{' '}
        {t('until', {
          time: formatters.dateTime(new Date(support.expiresAt)),
        })}
      </p>
      <Button
        size="sm"
        variant="secondary"
        disabled={end.isPending}
        onClick={() => {
          end.mutate();
        }}
      >
        {t('end')}
      </Button>
    </section>
  );
}
