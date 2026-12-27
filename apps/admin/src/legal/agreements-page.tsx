// What somebody has to accept before they go on (DAT-003; P7.6.4): the platform's terms and privacy
// policy for themselves, the data-processing agreement for each organization they own. Asked for at
// the first sign-in, and again when a text has a new version.
import { Button, Checkbox, Label, useToast } from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useFormatter, useTranslations } from 'use-intl';

import type { AdminApi, Me } from '../api.ts';
import { AuthCard, AuthFrame } from '../components/auth-layout.tsx';
import { messageKeyOf, problemCodeOf, useDescribeFailure } from '../errors.ts';
import { useSignOut } from '../shell/use-sign-out.ts';
import { LegalLink } from './legal-link.tsx';

type Agreement = NonNullable<Me['agreements']>[number];

export function AgreementsPage({
  api,
  me,
  agreements,
}: {
  readonly api: AdminApi;
  readonly me: Me;
  readonly agreements: readonly Agreement[];
}): JSX.Element {
  const t = useTranslations('admin.agreements');
  const tShell = useTranslations('admin.shell');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const signOut = useSignOut(api);
  const confirmId = useId();
  const requiredId = useId();
  const [confirmed, setConfirmed] = useState(false);
  const [asked, setAsked] = useState(false);
  const accept = useMutation({
    mutationFn: () => api.acceptAgreements({ body: { agreements: [...agreements] } }),
    meta: { failures: 'local' },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
    onError: async (error) => {
      const outdated = problemCodeOf(error) === 'conflict';
      toast({
        title: t('failed'),
        description: outdated ? t('outdated') : describeFailure(error),
        tone: 'danger',
      });
      if (!outdated) return;
      setConfirmed(false);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const groups = [...new Set(agreements.map(({ organizationId }) => organizationId))];
  const nameOf = (id: string): string =>
    me.organizations.find((organization) => organization.id === id)?.name ?? '';
  const missing = asked && !confirmed;
  return (
    <AuthFrame>
      <AuthCard
        title={t('title')}
        description={t('description', { productName: tShell('productName') })}
        footer={
          <Button
            variant="ghost"
            disabled={signOut.isPending}
            onClick={() => {
              signOut.mutate();
            }}
          >
            {t('signOut')}
          </Button>
        }
      >
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setAsked(true);
            if (confirmed) accept.mutate();
          }}
        >
          {groups.map((organizationId) => (
            <section key={organizationId ?? 'person'} className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">
                {organizationId === null
                  ? t('personal')
                  : t('organization', { name: nameOf(organizationId) })}
              </h2>
              <ul className="flex flex-col gap-2">
                {agreements
                  .filter((agreement) => agreement.organizationId === organizationId)
                  .map((agreement) => (
                    <AgreementItem key={agreement.document} agreement={agreement} />
                  ))}
              </ul>
            </section>
          ))}
          <div className="flex flex-col gap-1">
            <div className="flex items-start gap-2">
              <Checkbox
                id={confirmId}
                checked={confirmed}
                aria-invalid={missing}
                {...(missing ? { 'aria-describedby': requiredId } : {})}
                onChange={(event) => {
                  setConfirmed(event.target.checked);
                }}
              />
              <Label htmlFor={confirmId}>{t('confirm')}</Label>
            </div>
            {missing ? (
              <p id={requiredId} role="alert" className="text-sm text-danger">
                {t('required')}
              </p>
            ) : null}
          </div>
          <Button type="submit" disabled={accept.isPending} aria-busy={accept.isPending}>
            {t('accept')}
          </Button>
        </form>
      </AuthCard>
    </AuthFrame>
  );
}

function AgreementItem({ agreement }: { readonly agreement: Agreement }): JSX.Element {
  const t = useTranslations('admin.agreements');
  const tLegal = useTranslations('admin.legal.documents');
  const format = useFormatter();
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4">
      <LegalLink document={agreement.document}>
        {tLegal(messageKeyOf(agreement.document))}
      </LegalLink>
      <span className="text-sm text-fg-muted">
        {t('version', { date: versionDate(format, agreement.version) })}
      </span>
    </li>
  );
}

/** A version is a day, the same one everywhere. */
export function versionDate(format: ReturnType<typeof useFormatter>, version: string): string {
  return format.dateTime(new Date(`${version}T00:00:00Z`), { dateStyle: 'long', timeZone: 'UTC' });
}
