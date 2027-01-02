// The entries of the navigation (UX §3): an icon and a name each, with the pages of a section below
// it. The section being worked in is open; another opens beside it without leaving the page.
import { Badge, cn } from '@sb/ui';
import { Link, useLocation } from '@tanstack/react-router';
import {
  BlocksIcon,
  ChartNoAxesColumnIcon,
  ChevronDownIcon,
  FileTextIcon,
  HouseIcon,
  InboxIcon,
  type LucideIcon,
  PaintbrushIcon,
  SettingsIcon,
  TagIcon,
  TicketPercentIcon,
  UsersIcon,
} from 'lucide-react';
import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import type { MeStore } from '../api.ts';
import { currentEntry, type VisibleEntry, visibleNavigation } from './navigation.ts';

export const SECTION_ICONS: Readonly<Partial<Record<VisibleEntry['label'], LucideIcon>>> = {
  home: HouseIcon,
  orders: InboxIcon,
  products: TagIcon,
  customers: UsersIcon,
  discounts: TicketPercentIcon,
  analytics: ChartNoAxesColumnIcon,
  content: FileTextIcon,
  onlineStore: PaintbrushIcon,
  apps: BlocksIcon,
  settings: SettingsIcon,
};

const ROW =
  'flex min-h-9 items-center rounded-md text-fg-muted transition-colors duration-(--sb-duration-fast) hover:bg-surface-sunken hover:text-fg pointer-coarse:min-h-11';

export function NavigationList({
  store,
  onNavigate,
}: {
  readonly store: MeStore;
  readonly onNavigate?: () => void;
}): JSX.Element {
  const pathname = useLocation({ select: (location) => location.pathname });
  const entries = visibleNavigation(store);
  const current = currentEntry(entries, store.id, pathname);
  // A page opened from the search or a link may have its entry below the edge of a long list.
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector('[data-current="true"]')
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no layout
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [current]);
  const settings = entries.find(({ label }) => label === 'settings');
  return (
    <>
      <ul
        ref={listRef}
        className="scrollbar-slim -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1"
      >
        {entries.map((entry) =>
          entry === settings ? null : (
            <NavigationSection
              key={entry.label}
              entry={entry}
              storeId={store.id}
              current={current}
              onNavigate={onNavigate}
            />
          ),
        )}
      </ul>
      {/* Always in the same place, whatever is open above; its page has the settings in groups. */}
      {settings === undefined ? null : (
        <ul className="mt-2 border-t border-border pt-2">
          <NavigationSection
            entry={{ ...settings, children: [] }}
            storeId={store.id}
            current={settings.children.some(({ to }) => to === current) ? settings.to : current}
            onNavigate={onNavigate}
          />
        </ul>
      )}
    </>
  );
}

function NavigationSection({
  entry,
  storeId,
  current,
  onNavigate,
}: {
  readonly entry: VisibleEntry;
  readonly storeId: string;
  readonly current: VisibleEntry['to'] | null;
  readonly onNavigate: (() => void) | undefined;
}): JSX.Element {
  const t = useTranslations('admin.navigation');
  const listId = useId();
  const isCurrent =
    current !== null && (entry.to === current || entry.children.some(({ to }) => to === current));
  // What was opened or closed by hand, until the work moves into the section or out of it.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [was, setWas] = useState(isCurrent);
  if (was !== isCurrent) {
    setWas(isCurrent);
    setChosen(null);
  }
  const isOpen = chosen ?? isCurrent;
  const Icon = SECTION_ICONS[entry.label];
  const hasChildren = entry.children.length > 0;
  return (
    <li>
      <div
        className={cn(
          ROW,
          isCurrent && 'text-fg',
          isCurrent &&
            !hasChildren &&
            'bg-accent-soft text-on-accent-soft hover:bg-accent-soft hover:text-on-accent-soft',
        )}
      >
        <Link
          to={entry.to}
          params={{ storeId }}
          activeOptions={{ exact: true, includeSearch: false }}
          // On one of its pages; on its own page the link says so itself.
          aria-current={isCurrent && !hasChildren ? 'true' : undefined}
          className="flex min-h-[inherit] min-w-0 flex-1 items-center gap-2.5 rounded-md ps-2.5 pe-2"
          onClick={onNavigate}
        >
          {Icon === undefined ? null : (
            <Icon aria-hidden className={cn('size-4.5 shrink-0', isCurrent && 'text-accent')} />
          )}
          <span className={'truncate font-medium'}>{t(entry.label)}</span>
          {entry.locked ? <Badge tone="accent">{t('upgrade')}</Badge> : null}
        </Link>
        {hasChildren ? (
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={isOpen ? listId : undefined}
            className="inline-flex min-h-[inherit] w-9 shrink-0 items-center justify-center rounded-md hover:text-fg pointer-coarse:w-11"
            onClick={() => {
              setChosen(!isOpen);
            }}
          >
            <ChevronDownIcon
              aria-hidden
              className={cn(
                'size-4 transition-transform duration-(--sb-duration-fast)',
                !isOpen && '-rotate-90 rtl:rotate-90',
              )}
            />
            <span className="sr-only">{t('pagesOf', { section: t(entry.label) })}</span>
          </button>
        ) : null}
      </div>
      {hasChildren && isOpen ? (
        <ul id={listId} className="flex flex-col gap-0.5 pt-0.5 pb-1.5">
          {entry.children.map((child) => (
            <li key={child.to}>
              <Link
                to={child.to}
                params={{ storeId }}
                activeOptions={{ exact: true, includeSearch: false }}
                data-current={child.to === current}
                className={cn(
                  ROW,
                  'min-h-8 justify-between gap-2 ps-9.5 pe-2',
                  child.to === current &&
                    'bg-accent-soft font-medium text-on-accent-soft hover:bg-accent-soft hover:text-on-accent-soft',
                )}
                onClick={onNavigate}
              >
                <span className="truncate">{t(child.label)}</span>
                {child.locked ? <Badge tone="accent">{t('upgrade')}</Badge> : null}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
