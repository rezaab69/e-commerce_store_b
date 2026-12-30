import { PageHeader } from '@sb/ui';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { AuthenticatorSection } from '../../../account/authenticator.tsx';
import { PasskeysSection } from '../../../account/passkeys.tsx';
import { PreferencesSection } from '../../../account/preferences.tsx';
import { ExternalAccountsSection } from '../../../account/external-accounts.tsx';
import { SessionsSection, SignInsSection } from '../../../account/sessions.tsx';
import { meQuery } from '../../../api.ts';
import { AppShell } from '../../../shell/app-shell.tsx';

/** How the signed-in person's own account is protected (P7.5.1, P7.5.4), outside every store. */
export const Route = createFileRoute('/_app/account/security')({ component: AccountSecurityPage });

function AccountSecurityPage(): JSX.Element {
  const { api } = Route.useRouteContext();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const t = useTranslations('admin.accountSecurity');
  return (
    <AppShell api={api} me={me} store={null}>
      <div className="flex w-full max-w-3xl flex-col gap-6 self-center">
        <PageHeader title={t('title')} description={me.user.email} />
        <PreferencesSection api={api} />
        <AuthenticatorSection api={api} />
        <PasskeysSection api={api} />
        <ExternalAccountsSection api={api} />
        <SessionsSection api={api} />
        <SignInsSection api={api} />
      </div>
    </AppShell>
  );
}
