import { PageHeader } from '@sb/ui';
import { createFileRoute, Link } from '@tanstack/react-router';
import {
  BanknoteIcon,
  BellIcon,
  BlocksIcon,
  CreditCardIcon,
  DatabaseIcon,
  HistoryIcon,
  KeyRoundIcon,
  type LucideIcon,
  MapPinIcon,
  PercentIcon,
  ReceiptTextIcon,
  ScaleIcon,
  ShieldCheckIcon,
  ShoppingCartIcon,
  StarIcon,
  StoreIcon,
  TruckIcon,
  UserCheckIcon,
  UsersIcon,
  WebhookIcon,
} from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { NoAccess } from '../../../../../components/route-states.tsx';
import { optionalMessage } from '../../../../../errors.ts';
import { type VisibleEntry, visibleNavigation } from '../../../../../shell/navigation.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings (UX §3): one entry per screen the user may open. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/')({
  component: SettingsPage,
});

type Label = VisibleEntry['label'];

/** What belongs together, in the order a merchant meets it. */
const GROUPS = [
  {
    group: 'business',
    labels: ['settingsGeneral', 'settingsPlan', 'settingsStaff', 'settingsLocations'],
  },
  {
    group: 'selling',
    labels: [
      'settingsPayments',
      'settingsCheckout',
      'settingsShipping',
      'settingsTaxes',
      'settingsInvoices',
    ],
  },
  {
    group: 'customers',
    labels: [
      'settingsCustomerAccounts',
      'settingsNotifications',
      'settingsReviews',
      'settingsPolicies',
      'settingsTracking',
    ],
  },
  {
    group: 'data',
    labels: [
      'settingsCustomData',
      'settingsAuditLog',
      'settingsApps',
      'settingsApiTokens',
      'settingsWebhooks',
    ],
  },
] as const satisfies readonly { readonly group: string; readonly labels: readonly Label[] }[];

const ICONS: Readonly<Partial<Record<Label, LucideIcon>>> = {
  settingsGeneral: StoreIcon,
  settingsPlan: BanknoteIcon,
  settingsStaff: UsersIcon,
  settingsLocations: MapPinIcon,
  settingsPayments: CreditCardIcon,
  settingsCheckout: ShoppingCartIcon,
  settingsShipping: TruckIcon,
  settingsTaxes: PercentIcon,
  settingsInvoices: ReceiptTextIcon,
  settingsCustomerAccounts: UserCheckIcon,
  settingsNotifications: BellIcon,
  settingsReviews: StarIcon,
  settingsPolicies: ScaleIcon,
  settingsTracking: ShieldCheckIcon,
  settingsCustomData: DatabaseIcon,
  settingsAuditLog: HistoryIcon,
  settingsApps: BlocksIcon,
  settingsApiTokens: KeyRoundIcon,
  settingsWebhooks: WebhookIcon,
};

function SettingsPage(): JSX.Element {
  const t = useTranslations('admin.settings');
  const store = useCurrentStore();
  const entries =
    visibleNavigation(store).find(({ label }) => label === 'settings')?.children ?? [];
  if (entries.length === 0) return <NoAccess />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} />
      {GROUPS.map(({ group, labels }) => {
        const shown = labels.flatMap((label) => entries.filter((entry) => entry.label === label));
        return shown.length === 0 ? null : (
          <section
            key={group}
            aria-labelledby={`settings-${group}`}
            className="flex flex-col gap-3"
          >
            <h2 id={`settings-${group}`} className="text-sm font-semibold text-fg-muted">
              {t(`groups.${group}`)}
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((entry) => (
                <li key={entry.to}>
                  <SettingsCard entry={entry} storeId={store.id} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function SettingsCard({
  entry,
  storeId,
}: {
  readonly entry: VisibleEntry;
  readonly storeId: string;
}): JSX.Element {
  const t = useTranslations();
  const Icon = ICONS[entry.label];
  return (
    <Link
      to={entry.to}
      params={{ storeId }}
      className="flex h-full items-start gap-3.5 rounded-lg border border-border bg-surface-raised p-4 shadow-sm transition-[border-color,box-shadow] duration-(--sb-duration-fast) hover:border-border-strong hover:shadow-md"
    >
      {Icon === undefined ? null : (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-sunken text-fg-muted">
          <Icon aria-hidden className="size-4.5" />
        </span>
      )}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-semibold">{t(`admin.navigation.${entry.label}`)}</span>
        <span className="text-fg-muted">
          {optionalMessage(t, `admin.settings.summaries.${entry.label}`)}
        </span>
      </span>
    </Link>
  );
}
