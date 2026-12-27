import { Button, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { accountSecurityQuery, type AdminApi, externalSignInQuery } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { useDescribeFailure } from '../errors.ts';
import { useAccountFormatters } from './use-account-formatters.ts';

/**
 * The accounts elsewhere that open this one (P7.5.3). They are linked by signing in with them, so
 * there is nothing to show where the platform offers no provider and none is linked.
 */
export function ExternalAccountsSection({ api }: { readonly api: AdminApi }): JSX.Element | null {
  const t = useTranslations('admin.accountSecurity.external');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const formatters = useAccountFormatters();
  const accounts = useQuery(accountSecurityQuery(api)).data?.externalAccounts ?? [];
  const provider = useQuery(externalSignInQuery(api)).data?.provider ?? null;
  const unlink = useMutation({
    mutationFn: (externalAccountId: string) =>
      api.removeExternalAccount({ params: { externalAccountId } }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account'] });
      toast({ title: t('unlinked') });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (provider === null && accounts.length === 0) return null;
  const name = provider?.name ?? t('unnamed');
  return (
    <Section title={t('title')}>
      {accounts.length === 0 ? (
        <p className="text-sm">{t('none', { name })}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {accounts.map((account) => (
            <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span className="text-sm">
                {t('linked', {
                  name,
                  email: account.email,
                  date: formatters.date(new Date(account.createdAt), 'long'),
                })}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={unlink.isPending}
                onClick={() => {
                  unlink.mutate(account.id);
                }}
              >
                {t('unlink')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
