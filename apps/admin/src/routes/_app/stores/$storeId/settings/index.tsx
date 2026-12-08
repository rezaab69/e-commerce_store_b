import { PageHeader } from '@sb/ui';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ChevronRightIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { NoAccess } from '../../../../../components/route-states.tsx';
import { optionalMessage } from '../../../../../errors.ts';
import { visibleNavigation } from '../../../../../shell/navigation.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings (UX §3): one entry per screen the user may open. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/')({
  component: SettingsPage,
});

function SettingsPage(): JSX.Element {
  const t = useTranslations('admin.settings');
  const tNavigation = useTranslations('admin.navigation');
  const tAll = useTranslations();
  const store = useCurrentStore();
  const entries =
    visibleNavigation(store).find(({ label }) => label === 'settings')?.children ?? [];
  if (entries.length === 0) return <NoAccess />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} />
      <ul className="grid max-w-3xl gap-3 sm:grid-cols-2">
        {entries.map((entry) => (
          <li key={entry.to}>
            <Link
              to={entry.to}
              params={{ storeId: store.id }}
              className="flex h-full items-center justify-between gap-3 rounded-lg border border-border bg-surface-raised p-4 hover:bg-surface-sunken"
            >
              <span className="flex flex-col gap-1">
                <span className="font-semibold">{tNavigation(entry.label)}</span>
                <span className="text-sm text-fg-muted">
                  {optionalMessage(tAll, `admin.settings.summaries.${entry.label}`)}
                </span>
              </span>
              <ChevronRightIcon
                aria-hidden
                className="size-5 shrink-0 text-fg-muted rtl:rotate-180"
              />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
