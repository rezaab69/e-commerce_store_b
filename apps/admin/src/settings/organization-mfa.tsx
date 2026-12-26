import { Button, useToast } from '@sb/ui';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, ME_QUERY_KEY, meQuery, type MeStore } from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { useDescribeFailure } from '../errors.ts';

/** Whether everybody in the organization's stores needs a second factor (P7.5.2), for its admins. */
export function OrganizationMfa({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element | null {
  const t = useTranslations('admin.settings.staff.mfa');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const organization = me.organizations.find(({ id }) => id === store.organizationId);
  const change = useMutation({
    mutationFn: ({ orgId, mfaRequired }: { orgId: string; mfaRequired: boolean }) =>
      api.updateOrganization({ params: { orgId }, body: { mfaRequired } }),
    meta: { failures: 'local' },
    onSuccess: async ({ mfaRequired }) => {
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      toast({ title: t(mfaRequired ? 'turnedOn' : 'turnedOff') });
    },
    onError: (error) => {
      toast({ title: t('failed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  if (organization?.role !== 'owner' && organization?.role !== 'admin') return null;
  const { id: orgId, name, mfaRequired } = organization;
  return (
    <Section title={t('title')} description={t('description', { organization: name })}>
      <p className="text-sm">{t(mfaRequired ? 'on' : 'off')}</p>
      {!mfaRequired && !me.user.hasMfa ? (
        <p className="text-sm">
          {t.rich('ownFirst', {
            link: (chunks) => (
              <Link to="/account/security" className="font-semibold underline underline-offset-2">
                {chunks}
              </Link>
            ),
          })}
        </p>
      ) : (
        <div>
          <Button
            variant="secondary"
            disabled={change.isPending}
            onClick={() => {
              change.mutate({ orgId, mfaRequired: !mfaRequired });
            }}
          >
            {t(mfaRequired ? 'turnOff' : 'turnOn')}
          </Button>
        </div>
      )}
    </Section>
  );
}
