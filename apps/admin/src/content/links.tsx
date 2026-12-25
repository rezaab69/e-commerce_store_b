// Links (P3.6.2): what a menu item, or a theme's `link` setting, goes to — a fixed page of the store,
// a product, collection, page or blog chosen with its picker, or an address (CNT-001; storefront §4). The
// dialog edits one link, with the item's title when it has one; `useLinkTitles` names the
// resources links go to, in one request per kind.
import {
  isMenuLinkAddress,
  MENU_ITEM_TITLE_MAX_LENGTH,
  MENU_LINK_URL_MAX_LENGTH,
  type MenuLink,
} from '@sb/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@sb/ui';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, blogsQuery, pagesQuery } from '../api.ts';
import { CollectionPicker } from '../catalog/collection-picker.tsx';
import { ProductPicker } from '../catalog/product-picker.tsx';
import { ContentPicker } from './content-picker.tsx';

/** The kinds a merchant chooses from. */
const LINK_KINDS = [
  'home',
  'collections',
  'search',
  'collection',
  'product',
  'page',
  'blog',
  'url',
] as const;

type LinkKind = (typeof LINK_KINDS)[number];

const isResourceKind = (kind: LinkKind) =>
  kind === 'product' || kind === 'collection' || kind === 'page' || kind === 'blog';

/** The key of a link to a resource in `useLinkTitles`'s answer. */
export function linkKey(link: MenuLink): string | null {
  return 'id' in link ? `${link.type}:${link.id}` : null;
}

/** The titles of what `links` go to, by `linkKey`. */
export function useLinkTitles(
  api: AdminApi,
  storeId: string,
  links: readonly MenuLink[],
): ReadonlyMap<string, string> {
  const idsOf = (type: 'product' | 'collection' | 'page') =>
    [...new Set(links.flatMap((link) => (link.type === type ? [link.id] : [])))].toSorted();
  const productIds = idsOf('product');
  const collectionIds = idsOf('collection');
  const products = useQuery({
    queryKey: ['stores', storeId, 'products', 'titles', productIds] as const,
    queryFn: ({ signal }) =>
      api.listProducts(
        {
          params: { storeId },
          query: { limit: 100, ids: productIds.join(','), expand: undefined },
        },
        { signal },
      ),
    enabled: productIds.length > 0,
  });
  const collections = useQuery({
    queryKey: ['stores', storeId, 'collections', 'titles', collectionIds] as const,
    queryFn: ({ signal }) =>
      api.listCollections(
        { params: { storeId }, query: { limit: 100, ids: collectionIds.join(',') } },
        { signal },
      ),
    enabled: collectionIds.length > 0,
  });
  const pageIds = idsOf('page');
  const pages = useQuery({
    ...pagesQuery(api, storeId, { limit: 100, ids: pageIds.join(',') }),
    enabled: pageIds.length > 0,
  });
  // A store has few blogs: all of them are one read.
  const blogs = useQuery({
    ...blogsQuery(api, storeId),
    enabled: links.some(({ type }) => type === 'blog'),
  });
  return new Map([
    ...(pages.data?.data ?? []).map(({ id, title }) => [`page:${id}`, title] as const),
    ...(blogs.data?.data ?? []).map(({ id, title }) => [`blog:${id}`, title] as const),
    ...(products.data?.data ?? []).map(({ id, title }) => [`product:${id}`, title] as const),
    ...(collections.data?.data ?? []).map(({ id, title }) => [`collection:${id}`, title] as const),
  ]);
}

/** What a link goes to, in words: "Product · Oak lamp", "/pages/about". */
export function useDescribeLink(): (link: MenuLink, titles: ReadonlyMap<string, string>) => string {
  const t = useTranslations('admin.links');
  return (link, titles) => {
    switch (link.type) {
      case 'url':
        return link.url;
      case 'home':
      case 'search':
      case 'collections':
        return t(`kinds.${link.type}`);
      case 'product':
      case 'collection':
      case 'page':
      case 'blog': {
        const title = titles.get(linkKey(link) ?? '');
        return title === undefined
          ? t('missing', { kind: t(`kinds.${link.type}`) })
          : t('resource', { kind: t(`kinds.${link.type}`), title });
      }
    }
  };
}

export interface LinkChoice {
  readonly title: string;
  readonly link: MenuLink;
}

export interface LinkDialogProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly heading: string;
  /** The item's title and link; a title field is shown when `title` is not `null`. */
  readonly initial: { readonly title: string | null; readonly link: MenuLink | null };
  readonly titles: ReadonlyMap<string, string>;
  readonly onConfirm: (choice: LinkChoice) => void;
}

function kindOf(link: MenuLink | null): LinkKind {
  return link === null ? 'collection' : link.type;
}

/** Edits a link, and the title of the item it belongs to (UX §5 "Pickers"). */
export function LinkDialog(props: LinkDialogProps): JSX.Element {
  const tDialog = useTranslations('ui.dialog');
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent closeLabel={tDialog('close')}>
        {/* Mounted while open, so that each opening starts from the item it edits. */}
        {props.open ? <LinkForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function LinkForm({
  api,
  storeId,
  onOpenChange,
  heading,
  initial,
  titles,
  onConfirm,
}: LinkDialogProps): JSX.Element {
  const t = useTranslations('admin.links');
  const id = useId();
  const [title, setTitle] = useState(initial.title ?? '');
  const [kind, setKind] = useState<LinkKind>(() => kindOf(initial.link));
  const [url, setUrl] = useState(initial.link?.type === 'url' ? initial.link.url : '');
  const [resource, setResource] = useState<{ id: string; title: string } | null>(() => {
    const link = initial.link;
    if (link === null || !('id' in link)) return null;
    return { id: link.id, title: titles.get(linkKey(link) ?? '') ?? link.id };
  });
  const [picking, setPicking] = useState(false);
  const [problems, setProblems] = useState<{ title?: string; target?: string }>({});
  const withTitle = initial.title !== null;

  const linkOfChoice = (): MenuLink | null => {
    switch (kind) {
      case 'home':
      case 'search':
      case 'collections':
        return { type: kind };
      case 'url':
        return isMenuLinkAddress(url.trim()) ? { type: 'url', url: url.trim() } : null;
      case 'product':
      case 'collection':
      case 'page':
      case 'blog':
        return resource === null ? null : { type: kind, id: resource.id };
    }
  };

  const submit = () => {
    const link = linkOfChoice();
    const found = {
      ...(withTitle && title.trim() === '' ? { title: t('titleRequired') } : {}),
      ...(link === null
        ? {
            target:
              kind === 'url'
                ? t('urlInvalid')
                : isResourceKind(kind)
                  ? t(`choose.${kind}Required`)
                  : t('urlInvalid'),
          }
        : {}),
    };
    setProblems(found);
    if (link === null || found.title !== undefined) return;
    onConfirm({ title: title.trim(), link });
    onOpenChange(false);
  };

  const describedBy = (field: 'title' | 'target') =>
    problems[field] === undefined ? undefined : `${id}-${field}-error`;

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription>{t('description')}</DialogDescription>
      </DialogHeader>
      {withTitle ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-title`}>{t('title')}</Label>
          <Input
            id={`${id}-title`}
            value={title}
            maxLength={MENU_ITEM_TITLE_MAX_LENGTH}
            aria-invalid={problems.title === undefined ? undefined : true}
            aria-describedby={describedBy('title')}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
          />
          {problems.title === undefined ? null : (
            <p id={`${id}-title-error`} className="text-sm text-danger">
              {problems.title}
            </p>
          )}
        </div>
      ) : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t('goesTo')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {LINK_KINDS.map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-kind`}
                value={value}
                checked={kind === value}
                onChange={() => {
                  setKind(value);
                  setResource(null);
                  setProblems({});
                }}
              />
              {t(`kinds.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>
      {kind === 'url' ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-url`}>{t('url')}</Label>
          <Input
            id={`${id}-url`}
            value={url}
            dir="ltr"
            inputMode="url"
            maxLength={MENU_LINK_URL_MAX_LENGTH}
            placeholder={t('urlPlaceholder')}
            aria-invalid={problems.target === undefined ? undefined : true}
            aria-describedby={describedBy('target') ?? `${id}-url-help`}
            onChange={(event) => {
              setUrl(event.target.value);
            }}
          />
          <p id={`${id}-url-help`} className="text-sm text-fg-muted">
            {t('urlHelp')}
          </p>
        </div>
      ) : isResourceKind(kind) ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm" aria-live="polite">
            {resource === null ? t(`choose.${kind}None`) : resource.title}
          </p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPicking(true);
            }}
          >
            {resource === null ? t(`choose.${kind}`) : t(`choose.${kind}Other`)}
          </Button>
          {kind === 'product' ? (
            <ProductPicker
              api={api}
              storeId={storeId}
              open={picking}
              onOpenChange={setPicking}
              title={t('choose.product')}
              chosen={new Set()}
              multiple={false}
              confirmLabel={t('choose.confirm')}
              onConfirm={([product]) => {
                if (product !== undefined) {
                  setResource({ id: product.id, title: product.title });
                  if (withTitle && title.trim() === '') setTitle(product.title);
                }
                setPicking(false);
              }}
            />
          ) : kind === 'page' || kind === 'blog' ? (
            <ContentPicker
              api={api}
              storeId={storeId}
              kind={kind}
              open={picking}
              onOpenChange={setPicking}
              onConfirm={(chosen) => {
                setResource({ id: chosen.id, title: chosen.title });
                if (withTitle && title.trim() === '') setTitle(chosen.title);
                setPicking(false);
              }}
            />
          ) : (
            <CollectionPicker
              api={api}
              storeId={storeId}
              open={picking}
              onOpenChange={setPicking}
              title={t('choose.collection')}
              chosen={new Set()}
              confirmLabel={t('choose.confirm')}
              onConfirm={([collection]) => {
                if (collection !== undefined) {
                  setResource({ id: collection.id, title: collection.title });
                  if (withTitle && title.trim() === '') setTitle(collection.title);
                }
                setPicking(false);
              }}
            />
          )}
        </div>
      ) : null}
      {problems.target === undefined ? null : (
        <p id={`${id}-target-error`} role="alert" className="text-sm text-danger">
          {problems.target}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            onOpenChange(false);
          }}
        >
          {t('cancel')}
        </Button>
        <Button type="submit">{t('done')}</Button>
      </DialogFooter>
    </form>
  );
}
