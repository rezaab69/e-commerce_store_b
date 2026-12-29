import {
  getPlatformMetrics,
  listAbuseReports,
  listAppReviews,
  listThemeReviews,
  listConsoleAnnouncements,
  listConsoleFlags,
  listConsoleOrganizations,
  listConsolePlans,
  listConsoleStores,
  listConsoleThemes,
  listConsoleUsers,
  listImpersonations,
  listPlatformAuditLog,
  listPlatformStaff,
  listWaitlist,
} from '@sb/contracts';
import { Badge, Button } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { Session } from '../api.ts';
import { mayCall } from '../session.ts';

/** The pages, each with the route it lives on: who may call it sees it. */
const PAGES = [
  { to: '/', label: 'metrics', route: getPlatformMetrics },
  { to: '/stores', label: 'stores', route: listConsoleStores },
  { to: '/organizations', label: 'organizations', route: listConsoleOrganizations },
  { to: '/users', label: 'users', route: listConsoleUsers },
  { to: '/visits', label: 'visits', route: listImpersonations },
  { to: '/abuse-reports', label: 'abuseReports', route: listAbuseReports },
  { to: '/app-reviews', label: 'appReviews', route: listAppReviews },
  { to: '/theme-reviews', label: 'themeReviews', route: listThemeReviews },
  { to: '/waitlist', label: 'waitlist', route: listWaitlist },
  { to: '/announcements', label: 'announcements', route: listConsoleAnnouncements },
  { to: '/plans', label: 'plans', route: listConsolePlans },
  { to: '/themes', label: 'themes', route: listConsoleThemes },
  { to: '/flags', label: 'flags', route: listConsoleFlags },
  { to: '/staff', label: 'staff', route: listPlatformStaff },
  { to: '/audit-log', label: 'auditLog', route: listPlatformAuditLog },
] as const;

export function Shell({
  children,
  session,
}: {
  readonly children: ReactNode;
  readonly session: Session;
}): JSX.Element {
  const t = useTranslations('shell');
  const router = useRouter();
  const signOut = useMutation({
    mutationFn: () => router.options.context.api.signOutOfConsole(),
    onSettled: async () => {
      await router.navigate({ to: '/sign-in', replace: true });
      router.options.context.queryClient.clear();
    },
  });
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only rounded-md bg-surface-raised px-3 py-2 focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50"
      >
        {t('skipToContent')}
      </a>
      <header className="flex min-h-14 flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <p className="font-semibold">{t('productName')}</p>
        <Badge tone="accent">{t(`roles.${session.role}`)}</Badge>
        <p className="ms-auto text-sm text-fg-muted">{session.user.email}</p>
        <Button
          size="sm"
          variant="secondary"
          disabled={signOut.isPending}
          onClick={() => {
            signOut.mutate();
          }}
        >
          {t('signOut')}
        </Button>
      </header>
      <div className="flex flex-1 flex-col md:flex-row">
        <nav
          aria-label={t('navigation')}
          className="border-b border-border p-3 md:w-52 md:shrink-0 md:border-e md:border-b-0"
        >
          <ul className="flex flex-wrap gap-1 md:flex-col">
            {PAGES.filter(({ route }) => mayCall(session.role, route)).map(({ label, to }) => (
              <li key={to}>
                <Link
                  to={to}
                  activeOptions={{ exact: to === '/', includeSearch: false }}
                  className="block rounded-md px-3 py-2 text-sm hover:bg-surface-sunken data-[status=active]:bg-surface-sunken data-[status=active]:font-semibold"
                >
                  {t(`pages.${label}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
