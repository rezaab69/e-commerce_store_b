// The admin shell (UX §6.1; P1.8.3): top bar with the store switcher and the user menu, the
// navigation at the inline start, and the page. On narrow screens the navigation is a drawer.
import {
  Badge,
  Button,
  cn,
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
import { useQuery } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import {
  ChevronsUpDownIcon,
  CreditCardIcon,
  LogOutIcon,
  MenuIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  StoreIcon,
  SunIcon,
} from 'lucide-react';
import { type JSX, lazy, type ReactNode, Suspense, useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Answer,
  type Me,
  type MeStore,
  paymentMethodsQuery,
  paymentModeQuery,
  versionQuery,
} from '../api.ts';
import { Brand } from '../components/brand.tsx';
import { LanguageSwitch } from '../components/language-switch.tsx';
import { AnnouncementBar } from '../announcements/announcement-bar.tsx';
import { HelpMenu } from '../help/help-menu.tsx';
import { APPEARANCES, setAppearance, useAppearance } from './appearance.ts';
import { NavigationList } from './navigation-list.tsx';
import { useSignOut } from './use-sign-out.ts';
import { can } from './navigation.ts';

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

const CommandPalette = lazy(async () => {
  const { CommandPalette: Palette } = await import('./command-palette.tsx');
  return { default: Palette };
});

export function AppShell({ api, me, store, children }: AppShellProps): JSX.Element {
  const t = useTranslations('admin.shell');
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The bar over a visit of platform staff keeps the top of the screen (P7-WP4).
  const isVisit = (me.support ?? null) !== null;
  return (
    <div
      data-sidebar={store === null ? undefined : ''}
      className="flex min-h-dvh flex-col bg-canvas"
    >
      <a
        href="#main"
        className="sr-only rounded-md bg-surface-raised px-3 py-2 shadow-md focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50"
      >
        {t('skipToContent')}
      </a>
      <header
        className={cn(
          'z-30 flex min-h-14 items-center gap-2 border-b border-border bg-surface px-2 py-2 md:px-4',
          !isVisit && 'md:sticky md:top-0',
          // One line, where a long store name gives way; the language switch of development needs two.
          import.meta.env.DEV && 'flex-wrap',
        )}
      >
        {store === null ? null : (
          <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
            <DrawerTrigger asChild>
              <Button variant="ghost" size="icon" className="md:hidden">
                <MenuIcon aria-hidden />
                <span className="sr-only">{t('openNavigation')}</span>
              </Button>
            </DrawerTrigger>
            <DrawerContent
              closeLabel={t('closeNavigation')}
              aria-describedby={undefined}
              className="overflow-hidden"
            >
              <DrawerTitle className="truncate pe-10 text-base font-semibold">
                {store.name}
              </DrawerTitle>
              <nav aria-label={t('mainNavigation')} className="flex min-h-0 flex-1 flex-col">
                <NavigationList
                  store={store}
                  onNavigate={() => {
                    setDrawerOpen(false);
                  }}
                />
              </nav>
            </DrawerContent>
          </Drawer>
        )}
        <div className="hidden pe-2 sm:block md:ps-1">
          <Brand nameClassName="hidden lg:inline" />
        </div>
        <StoreSwitcher me={me} store={store} />
        {store === null ? null : <PaymentMode api={api} store={store} />}
        {store === null ? null : <Search api={api} store={store} />}
        <div className={cn('flex items-center gap-1', store === null && 'ms-auto')}>
          {import.meta.env.DEV ? <LanguageSwitch /> : null}
          <HelpMenu />
          <UserMenu api={api} me={me} />
        </div>
      </header>
      <div className="flex flex-1">
        {store === null ? null : (
          <nav
            aria-label={t('mainNavigation')}
            className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-60 shrink-0 flex-col border-e border-border bg-surface px-3 py-4 md:flex"
          >
            <NavigationList store={store} />
          </nav>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <AnnouncementBar api={api} />
          <main
            id="main"
            tabIndex={-1}
            className="flex w-full min-w-0 flex-1 flex-col p-4 pb-12 outline-none md:p-8"
          >
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}

const isApple = (): boolean => /Mac|iPhone|iPad/u.test(navigator.userAgent);

/** Opens the search from the top bar, or by Ctrl K and ⌘ K from wherever the focus is. */
function Search({ api, store }: { readonly api: AdminApi; readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.palette');
  const [isOpen, setIsOpen] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return;
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      event.preventDefault();
      setIsOpen((open) => !open);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  return (
    <div className="ms-auto flex justify-center md:mx-auto md:w-full md:max-w-md md:flex-1 md:px-2">
      <button
        type="button"
        aria-keyshortcuts="Control+K Meta+K"
        className="inline-flex size-9 items-center justify-center gap-2.5 rounded-md text-sm text-fg-muted transition-colors duration-(--sb-duration-fast) hover:bg-surface-sunken hover:text-fg md:w-full md:justify-start md:border md:border-border md:bg-canvas md:px-3 pointer-coarse:size-11 md:pointer-coarse:w-full"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <SearchIcon aria-hidden className="size-4 shrink-0" />
        <span className="sr-only md:not-sr-only">{t('open')}</span>
        <kbd
          aria-hidden
          className="ms-auto hidden rounded-sm border border-border bg-surface px-1.5 py-0.5 font-sans text-xs md:inline"
        >
          {isApple() ? '⌘ K' : 'Ctrl K'}
        </kbd>
      </button>
      {isOpen ? (
        <Suspense>
          <CommandPalette
            api={api}
            store={store}
            onClose={() => {
              setIsOpen(false);
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
}

/**
 * Whether the store takes real money (PAY-006): on every page, so that nobody takes a test for a
 * sale. Green is for a payment gateway that is connected and live; without any method, or with
 * nothing but cash and bank transfers, it warns. Only those who manage payments may see the methods:
 * to others a live store says so without a color. It says nothing while the mode is not known.
 */
function PaymentMode({
  api,
  store,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
}): JSX.Element | null {
  const t = useTranslations('admin.shell.paymentMode');
  const mode = useQuery(paymentModeQuery(api, store.id)).data?.mode;
  const managesPayments = can(store, 'payments:manage');
  const methods = useQuery({
    ...paymentMethodsQuery(api, store.id),
    enabled: managesPayments && mode === 'live',
  }).data;
  if (mode === undefined || (mode === 'live' && managesPayments && methods === undefined)) {
    return null;
  }
  // A manual method has no credentials.
  const hasGateway = methods?.some((each) => each.enabled && each.credentialsHint !== null);
  const state = mode === 'live' && hasGateway === false ? 'manual' : (mode ?? 'none');
  const tone = state !== 'live' ? 'warning' : hasGateway === true ? 'success' : 'neutral';
  // On a phone a sign of the same color, with the words for those who listen.
  const badge = (
    <Badge tone={tone} title={t(state)} className="max-sm:size-8 max-sm:justify-center max-sm:px-0">
      <CreditCardIcon aria-hidden className="size-4 sm:hidden" />
      <span className="sr-only sm:not-sr-only">{t(state)}</span>
    </Badge>
  );
  return managesPayments ? (
    <Link
      to="/stores/$storeId/settings/payments"
      params={{ storeId: store.id }}
      className="inline-flex rounded-full"
    >
      {badge}
    </Link>
  ) : (
    badge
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
        <Button variant="secondary" className="min-w-0 max-w-64 shrink justify-between">
          <StoreIcon aria-hidden className="text-fg-muted" />
          <span className="truncate">{store?.name ?? t('chooseStore')}</span>
          <ChevronsUpDownIcon aria-hidden className="text-fg-muted" />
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

/** The first letters of the first and the last name, whole also where one takes two code units. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/u);
  const chosen = words.length > 1 ? [words[0], words.at(-1)] : words;
  return chosen
    .map((word) => /^./u.exec(word ?? '')?.[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

const APPEARANCE_ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon } as const;

/** Light, dark, or as the device is; kept in this browser. */
function AppearanceChoice(): JSX.Element {
  const t = useTranslations('admin.shell.appearance');
  const appearance = useAppearance();
  return (
    <>
      <DropdownMenuLabel>{t('title')}</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        aria-label={t('title')}
        value={appearance}
        onValueChange={(value) => {
          const chosen = APPEARANCES.find((each) => each === value);
          if (chosen !== undefined) setAppearance(chosen);
        }}
      >
        {APPEARANCES.map((each) => {
          const Icon = APPEARANCE_ICONS[each];
          return (
            <DropdownMenuRadioItem
              key={each}
              value={each}
              // The menu stays open, so that the choice is seen and can be changed again.
              onSelect={(event) => {
                event.preventDefault();
              }}
            >
              <Icon aria-hidden />
              {t(each)}
            </DropdownMenuRadioItem>
          );
        })}
      </DropdownMenuRadioGroup>
    </>
  );
}

/** What runs here: the version, or while the product has none the commit; `null` when neither is known. */
function releaseOf(running: Answer<'getVersion'> | undefined): string | null {
  if (running === undefined) return null;
  return running.version === '0.0.0' ? (running.commit?.slice(0, 8) ?? null) : running.version;
}

/** The signed-in user, the look of the admin, and signing out (IDN-002). */
function UserMenu({ api, me }: { readonly api: AdminApi; readonly me: Me }): JSX.Element {
  const t = useTranslations('admin.shell');
  const version = useQuery(versionQuery(api));
  const release = releaseOf(version.data);
  const signOut = useSignOut(api);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full">
          <span
            aria-hidden
            className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-xs font-semibold text-on-accent-soft"
          >
            {initialsOf(me.user.name)}
          </span>
          <span className="sr-only">{t('userMenu', { name: me.user.name })}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="flex flex-col gap-0.5">
          <span className="text-sm font-semibold text-fg">{me.user.name}</span>
          <span>{me.user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <AppearanceChoice />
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
        {release === null ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('version', { version: release })}</DropdownMenuLabel>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
