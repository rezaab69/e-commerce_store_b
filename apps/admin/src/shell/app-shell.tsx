// The admin shell (UX §6.1; P1.8.3): top bar with the store switcher and the user menu, the
// navigation at the inline start, and the page. On narrow screens the navigation is a drawer.
import {
  Badge,
  Button,
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import {
  ChevronsUpDownIcon,
  LogOutIcon,
  MenuIcon,
  PlusIcon,
  ShieldCheckIcon,
  StoreIcon,
  UserIcon,
} from 'lucide-react';
import { type JSX, type ReactNode, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type Me, type MeStore, paymentModeQuery, versionQuery } from '../api.ts';
import { DevLocaleSwitch } from '../components/dev-locale-switch.tsx';
import { visibleNavigation, type VisibleEntry } from './navigation.ts';

export interface AppShellProps {
  readonly api: AdminApi;
  readonly me: Me;
  /** The store being worked on; `null` outside every store, as in the create-store wizard. */
  readonly store: MeStore | null;
  readonly children: ReactNode;
}

/** Whether the user may create stores: owners and admins of an organization (TEN-002). */
export function canCreateStores(me: Me): boolean {
  return me.organizations.some(({ role }) => role === 'owner' || role === 'admin');
}

export function AppShell({ api, me, store, children }: AppShellProps): JSX.Element {
  const t = useTranslations('admin.shell');
  const [drawerOpen, setDrawerOpen] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only rounded-md bg-surface-raised px-3 py-2 focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50"
      >
        {t('skipToContent')}
      </a>
      <header className="flex min-h-14 flex-wrap items-center gap-2 border-b border-border px-2 py-2 md:px-4">
        {store === null ? null : (
          <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
            <DrawerTrigger asChild>
              <Button variant="ghost" size="icon" className="md:hidden">
                <MenuIcon aria-hidden />
                <span className="sr-only">{t('openNavigation')}</span>
              </Button>
            </DrawerTrigger>
            <DrawerContent closeLabel={t('closeNavigation')} aria-describedby={undefined}>
              <DrawerTitle className="text-base font-semibold">{store.name}</DrawerTitle>
              <Navigation
                store={store}
                onNavigate={() => {
                  setDrawerOpen(false);
                }}
              />
            </DrawerContent>
          </Drawer>
        )}
        <p className="hidden px-2 text-base font-semibold sm:block">{t('productName')}</p>
        <StoreSwitcher me={me} store={store} />
        {store === null ? null : <PaymentMode api={api} storeId={store.id} />}
        <div className="ms-auto flex items-center gap-2">
          {import.meta.env.DEV ? <DevLocaleSwitch /> : null}
          <UserMenu api={api} me={me} />
        </div>
      </header>
      <div className="flex flex-1">
        {store === null ? null : (
          <nav
            aria-label={t('mainNavigation')}
            className="hidden w-56 shrink-0 border-e border-border p-3 md:block"
          >
            <NavigationList store={store} />
          </nav>
        )}
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col p-4 md:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}

/**
 * Whether the store takes real money (PAY-006): on every page, so that nobody takes a test for a
 * sale. It says nothing while no payment method is on, or while the mode is not known.
 */
function PaymentMode({
  api,
  storeId,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
}): JSX.Element | null {
  const t = useTranslations('admin.shell.paymentMode');
  const mode = useQuery(paymentModeQuery(api, storeId)).data?.mode ?? null;
  return mode === null ? null : (
    <Badge tone={mode === 'test' ? 'warning' : 'success'}>{t(mode)}</Badge>
  );
}

/** The navigation in the drawer, a landmark of its own with the same name. */
function Navigation({
  store,
  onNavigate,
}: {
  readonly store: MeStore;
  readonly onNavigate: () => void;
}): JSX.Element {
  const t = useTranslations('admin.shell');
  return (
    <nav aria-label={t('mainNavigation')}>
      <NavigationList store={store} onNavigate={onNavigate} />
    </nav>
  );
}

const LINK_CLASSES =
  'flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm hover:bg-surface-sunken pointer-coarse:min-h-11 data-[status=active]:bg-surface-sunken data-[status=active]:font-semibold';

function NavigationList({
  store,
  onNavigate,
}: {
  readonly store: MeStore;
  readonly onNavigate?: () => void;
}): JSX.Element {
  return (
    <ul className="flex flex-col gap-1">
      {visibleNavigation(store).map((entry) => (
        <NavigationItem key={entry.to} entry={entry} storeId={store.id} onNavigate={onNavigate} />
      ))}
    </ul>
  );
}

function NavigationItem({
  entry,
  storeId,
  onNavigate,
}: {
  readonly entry: VisibleEntry;
  readonly storeId: string;
  readonly onNavigate: (() => void) | undefined;
}): JSX.Element {
  const t = useTranslations('admin.navigation');
  return (
    <li>
      <Link
        to={entry.to}
        params={{ storeId }}
        activeOptions={{ exact: true }}
        className={LINK_CLASSES}
        onClick={onNavigate}
      >
        <span>{t(entry.label)}</span>
        {entry.locked ? <Badge tone="accent">{t('upgrade')}</Badge> : null}
      </Link>
      {entry.children.length === 0 ? null : (
        <ul className="ms-3 mt-1 flex flex-col gap-1 border-s border-border ps-2">
          {entry.children.map((child) => (
            <NavigationItem
              key={child.to}
              entry={child}
              storeId={storeId}
              onNavigate={onNavigate}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Switches between the user's stores (TEN-003), and creates another. */
function StoreSwitcher({
  me,
  store,
}: {
  readonly me: Me;
  readonly store: MeStore | null;
}): JSX.Element {
  const t = useTranslations('admin.shell');
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" className="max-w-[60vw] justify-between sm:max-w-64">
          <StoreIcon aria-hidden />
          <span className="truncate">{store?.name ?? t('chooseStore')}</span>
          <ChevronsUpDownIcon aria-hidden />
          <span className="sr-only">{t('switchStore')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>{t('stores')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={store?.id ?? ''}
          onValueChange={(storeId) => {
            void router.navigate({ to: '/stores/$storeId', params: { storeId } });
          }}
        >
          {me.stores.map((option) => (
            <DropdownMenuRadioItem key={option.id} value={option.id}>
              <span className="truncate">{option.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {canCreateStores(me) ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/stores/new">
                <PlusIcon aria-hidden />
                {t('createStore')}
              </Link>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The signed-in user, and signing out (IDN-002). */
function UserMenu({ api, me }: { readonly api: AdminApi; readonly me: Me }): JSX.Element {
  const t = useTranslations('admin.shell');
  const router = useRouter();
  const version = useQuery(versionQuery(api));
  const signOut = useMutation({
    mutationFn: () => api.signOut(),
    onSuccess: async () => {
      await router.navigate({ to: '/sign-in', search: { notice: 'signedOut' }, replace: true });
      router.options.context.queryClient.clear();
    },
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon">
          <UserIcon aria-hidden />
          <span className="sr-only">{t('userMenu', { name: me.user.name })}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold text-fg">{me.user.name}</span>
          <span>{me.user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {/* A visit of platform staff opens a store, not an account. */}
          {(me.support ?? null) === null ? (
            <DropdownMenuItem asChild>
              <Link to="/account/security">
                <ShieldCheckIcon aria-hidden />
                {t('accountSecurity')}
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            disabled={signOut.isPending}
            onSelect={() => {
              signOut.mutate();
            }}
          >
            <LogOutIcon aria-hidden />
            {t('signOut')}
          </DropdownMenuItem>
        </DropdownMenuGroup>
        {version.data === undefined ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('version', { version: version.data.version })}</DropdownMenuLabel>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
