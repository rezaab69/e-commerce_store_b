import { createRootRouteWithContext, Link, Outlet } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { DevLocaleSwitch } from '../components/dev-locale-switch.tsx';
import { NotFound, RouteError } from '../components/route-states.tsx';
import type { RouterContext } from '../router-context.ts';

export const Route = createRootRouteWithContext<RouterContext>()({
  component: Shell,
  errorComponent: RouteError,
  notFoundComponent: NotFound,
});

/**
 * The admin shell (UX §6.1). A placeholder until P1-WP8 brings the store switcher, the full
 * navigation and its drawer on narrow screens.
 */
function Shell(): JSX.Element {
  const t = useTranslations('admin.shell');
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only rounded-md bg-surface-raised px-3 py-2 focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50"
      >
        {t('skipToContent')}
      </a>
      <header className="flex min-h-14 flex-wrap items-center gap-4 border-b border-border px-4 py-2">
        <p className="text-base font-semibold">{t('productName')}</p>
        {import.meta.env.DEV ? (
          <div className="ms-auto">
            <DevLocaleSwitch />
          </div>
        ) : null}
      </header>
      <div className="flex flex-1">
        <nav
          aria-label={t('mainNavigation')}
          className="hidden w-56 shrink-0 border-e border-border p-3 md:block"
        >
          <ul className="flex flex-col gap-1">
            <li>
              <Link
                to="/"
                activeOptions={{ exact: true }}
                className="block rounded-md px-3 py-2 text-sm hover:bg-surface-sunken data-[status=active]:bg-surface-sunken data-[status=active]:font-medium"
              >
                {t('home')}
              </Link>
            </li>
          </ul>
        </nav>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
