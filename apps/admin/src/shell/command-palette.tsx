// The search of the top bar (UX §6.1), opened by Ctrl K or ⌘ K from any page: pages by their name,
// what one often comes to do, and the products, orders and customers found by the same words. Only
// what the role may open is offered.
import { cn, Dialog, DialogContent, DialogTitle } from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import {
  CornerDownLeftIcon,
  ExternalLinkIcon,
  InboxIcon,
  type LucideIcon,
  PlusIcon,
  SearchIcon,
  TagIcon,
  UserIcon,
} from 'lucide-react';
import { type JSX, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  customersQuery,
  type MeStore,
  ordersQuery,
  productsQuery,
  storeQuery,
} from '../api.ts';
import { customerName } from '../customers/customer-form.ts';
import { storefrontUrl } from '../env.ts';
import { useDebounced } from '../lists/use-debounced.ts';
import { SECTION_ICONS } from './navigation-list.tsx';
import { can, visibleNavigation } from './navigation.ts';

/** One letter finds nearly everything, which helps nobody. */
const MIN_LETTERS = 2;
const RECORDS = 4;
const PAGES = 7;

interface Choice {
  readonly key: string;
  readonly title: string;
  readonly note?: string;
  readonly icon: LucideIcon | undefined;
  readonly run: () => void;
}

interface Group {
  readonly key: 'actions' | 'pages' | 'products' | 'orders' | 'customers';
  readonly choices: readonly Choice[];
}

export function CommandPalette({
  api,
  store,
  onClose,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.palette');
  const tDialog = useTranslations('ui.dialog');
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const { groups, isSearching } = useChoices(api, store, text.trim());
  const choices = groups.flatMap((group) => group.choices);
  const marked = Math.min(at, Math.max(0, choices.length - 1));
  const optionId = (index: number) => `${id}-option-${String(index)}`;

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [marked]);

  const choose = (choice: Choice | undefined) => {
    if (choice === undefined) return;
    onClose();
    choice.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Enter and the arrows also choose among the suggestions of an input method.
    if (event.nativeEvent.isComposing || choices.length === 0) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(choices[marked]);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setAt((marked + step + choices.length) % choices.length);
  };

  let index = -1;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        closeLabel={tDialog('close')}
        aria-describedby={undefined}
        className="mt-[12dvh] mb-auto flex max-h-[70dvh] max-w-xl flex-col gap-0 overflow-hidden p-0 sm:p-0"
      >
        <DialogTitle className="sr-only">{t('title')}</DialogTitle>
        <div className="flex items-center gap-3 border-b border-border ps-4 pe-14">
          <SearchIcon aria-hidden className="size-4.5 shrink-0 text-fg-muted" />
          <input
            role="combobox"
            aria-label={t('title')}
            aria-expanded
            aria-autocomplete="list"
            aria-controls={`${id}-list`}
            aria-activedescendant={choices.length === 0 ? undefined : optionId(marked)}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('placeholder')}
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-fg-muted"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setAt(0);
            }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div
          ref={listRef}
          id={`${id}-list`}
          role="listbox"
          aria-label={t('results')}
          aria-busy={isSearching}
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2"
        >
          {groups.map((group) => (
            <div key={group.key} role="group" aria-labelledby={`${id}-${group.key}`}>
              <p
                id={`${id}-${group.key}`}
                className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-fg-muted"
              >
                {t(`groups.${group.key}`)}
              </p>
              {group.choices.map((choice) => {
                index += 1;
                const own = index;
                const Icon = choice.icon;
                return (
                  <div
                    key={choice.key}
                    id={optionId(own)}
                    role="option"
                    aria-selected={own === marked}
                    className={cn(
                      'flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 pointer-coarse:min-h-11',
                      own === marked && 'bg-accent-soft text-on-accent-soft',
                    )}
                    onPointerMove={() => {
                      setAt(own);
                    }}
                    // The focus stays in the field, which the list belongs to.
                    onPointerDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      choose(choice);
                    }}
                  >
                    {Icon === undefined ? null : <Icon aria-hidden className="size-4 shrink-0" />}
                    <span className="min-w-0 flex-1 truncate font-medium">
                      <bdi>{choice.title}</bdi>
                    </span>
                    {choice.note === undefined ? null : (
                      <span
                        className={cn(
                          'max-w-[45%] truncate text-xs',
                          own !== marked && 'text-fg-muted',
                        )}
                      >
                        {choice.note}
                      </span>
                    )}
                    {own === marked ? (
                      <CornerDownLeftIcon
                        aria-hidden
                        className="size-3.5 shrink-0 rtl:-scale-x-100"
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <p
          role="status"
          className={cn('px-4 pb-8 text-center text-fg-muted', choices.length > 0 && 'sr-only')}
        >
          {choices.length > 0
            ? t('count', { count: choices.length })
            : isSearching
              ? t('searching')
              : t('nothing', { text: text.trim() })}
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** What is offered for `text`: with nothing typed, what one comes for most. */
function useChoices(
  api: AdminApi,
  store: MeStore,
  text: string,
): { readonly groups: readonly Group[]; readonly isSearching: boolean } {
  const t = useTranslations('admin.palette');
  const tNavigation = useTranslations('admin.navigation');
  const router = useRouter();
  const storeId = store.id;
  const params = { storeId };
  const q = useDebounced(text);
  const mayAsk = q.length >= MIN_LETTERS && text.length >= MIN_LETTERS;
  const query = { limit: RECORDS, q };
  const details = useQuery(storeQuery(api, storeId));
  const products = useQuery({
    ...productsQuery(api, storeId, { ...query, expand: undefined }),
    enabled: mayAsk && can(store, 'products:read'),
  });
  const orders = useQuery({
    ...ordersQuery(api, storeId, query),
    enabled: mayAsk && can(store, 'orders:read'),
  });
  const customers = useQuery({
    ...customersQuery(api, storeId, query),
    enabled: mayAsk && can(store, 'customers:read'),
  });

  const words = text.toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(words);
  const domain = details.data?.primaryDomain;

  const pages = visibleNavigation(store).flatMap((entry): readonly Choice[] => {
    const section = tNavigation(entry.label);
    const icon = SECTION_ICONS[entry.label];
    const own: Choice = {
      key: entry.label,
      title: section,
      icon,
      run: () => void router.navigate({ to: entry.to, params }),
    };
    // A section's own page is the first of its pages, which its name finds as well.
    const isOwnPage = !entry.children.some(({ to }) => to === entry.to);
    if (text === '') return [own];
    return [
      ...(isOwnPage && matches(section) ? [own] : []),
      ...entry.children
        .filter((child) => matches(`${section} ${tNavigation(child.label)}`))
        .map((child) => ({
          key: child.label,
          title: tNavigation(child.label),
          note: section,
          icon,
          run: () => void router.navigate({ to: child.to, params }),
        })),
    ];
  });

  const actions: readonly (Choice & { readonly isOffered: boolean })[] = [
    {
      key: 'addProduct',
      title: t('actions.addProduct'),
      icon: PlusIcon,
      isOffered: can(store, 'products:write'),
      run: () => void router.navigate({ to: '/stores/$storeId/products/new', params }),
    },
    {
      key: 'createOrder',
      title: t('actions.createOrder'),
      icon: PlusIcon,
      isOffered: can(store, 'orders:write'),
      run: () => void router.navigate({ to: '/stores/$storeId/orders/drafts/new', params }),
    },
    {
      key: 'addCustomer',
      title: t('actions.addCustomer'),
      icon: PlusIcon,
      isOffered: can(store, 'customers:write'),
      run: () => void router.navigate({ to: '/stores/$storeId/customers/new', params }),
    },
    {
      key: 'createDiscount',
      title: t('actions.createDiscount'),
      icon: PlusIcon,
      isOffered: can(store, 'discounts:write'),
      run: () => void router.navigate({ to: '/stores/$storeId/discounts/new', params }),
    },
    {
      key: 'viewStore',
      title: t('actions.viewStore'),
      icon: ExternalLinkIcon,
      isOffered: domain !== undefined,
      run: () => {
        if (domain !== undefined) window.open(storefrontUrl(domain), '_blank', 'noreferrer');
      },
    },
  ];

  const groups: readonly Group[] = [
    {
      key: 'products',
      choices: (mayAsk ? (products.data?.data ?? []) : []).map(
        ({ id: productId, title, vendor }) => ({
          key: productId,
          title,
          ...(vendor === null ? {} : { note: vendor }),
          icon: TagIcon,
          run: () =>
            void router.navigate({
              to: '/stores/$storeId/products/$productId',
              params: { storeId, productId },
            }),
        }),
      ),
    },
    {
      key: 'orders',
      choices: (mayAsk ? (orders.data?.data ?? []) : []).map(
        ({ id: orderId, name, customerName: customer, email }) => ({
          key: orderId,
          title: name,
          note: customer === '' ? email : customer,
          icon: InboxIcon,
          run: () =>
            void router.navigate({
              to: '/stores/$storeId/orders/$orderId',
              params: { storeId, orderId },
            }),
        }),
      ),
    },
    {
      key: 'customers',
      choices: (mayAsk ? (customers.data?.data ?? []) : []).map((customer) => ({
        key: customer.id,
        title: customerName(customer),
        note: customer.email,
        icon: UserIcon,
        run: () =>
          void router.navigate({
            to: '/stores/$storeId/customers/$customerId',
            params: { storeId, customerId: customer.id },
          }),
      })),
    },
    { key: 'pages', choices: text === '' ? pages : pages.slice(0, PAGES) },
    {
      key: 'actions',
      choices: actions.filter(({ isOffered, title }) => isOffered && matches(title)),
    },
  ];
  const inOrder = text === '' ? groups.toReversed() : groups;
  return {
    groups: inOrder.filter(({ choices }) => choices.length > 0),
    isSearching:
      text.length >= MIN_LETTERS &&
      (q !== text || products.isFetching || orders.isFetching || customers.isFetching),
  };
}
