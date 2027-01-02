// The shell before anybody knows whose it is: while the session is read, a page opened by its address
// or refreshed shows the top bar, the navigation and a page that loads, in the places they will have.
// index.html draws the same outline before this script has arrived.
import { Skeleton } from '@sb/ui';
import { useLocation } from '@tanstack/react-router';
import type { JSX } from 'react';

import { Brand } from '../components/brand.tsx';
import { PageSkeleton } from '../components/route-states.tsx';
import { lastStore } from './last-store.ts';

/** Whether the page at `pathname` will stand in a store's shell, as the full-screen editor does not. */
export function opensInShell(pathname: string): boolean {
  if (pathname === '/') return lastStore() !== null;
  return /^\/stores\/(?!new(?:\/|$))[^/]+(?!\/editor\/)(?:\/|$)/u.test(pathname);
}

/** As many entries as the navigation usually has above Settings. */
const ENTRIES = {
  home: 'w-14',
  orders: 'w-16',
  products: 'w-20',
  customers: 'w-24',
  discounts: 'w-20',
  analytics: 'w-20',
  content: 'w-16',
  onlineStore: 'w-24',
  apps: 'w-12',
};

export function ShellSkeleton(): JSX.Element {
  const isInShell = useLocation({ select: ({ pathname }) => opensInShell(pathname) });
  if (!isInShell) {
    return (
      <div className="p-4 md:p-8">
        <PageSkeleton />
      </div>
    );
  }
  return (
    <div data-sidebar="" className="flex min-h-dvh flex-col bg-canvas">
      <div className="flex min-h-14 items-center gap-2 border-b border-border bg-surface px-2 py-2 md:px-4">
        <div className="hidden pe-2 sm:block md:ps-1">
          <Brand nameClassName="hidden lg:inline" />
        </div>
        <Skeleton className="h-9 w-40" />
        <Skeleton className="ms-auto size-9 md:mx-auto md:w-full md:max-w-md" />
        <Skeleton className="size-8 rounded-full" />
      </div>
      <div className="flex flex-1">
        <div className="hidden w-60 shrink-0 flex-col gap-0.5 border-e border-border bg-surface px-3 py-4 md:flex">
          {Object.entries(ENTRIES).map(([entry, width]) => (
            <span key={entry} className="flex h-9 items-center gap-2.5 ps-2.5">
              <Skeleton className="size-4.5" />
              <Skeleton className={`h-3.5 ${width}`} />
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1 p-4 md:p-8">
          <PageSkeleton />
        </div>
      </div>
    </div>
  );
}
