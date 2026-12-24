// Which template is edited (P5.2.5): choosing one opens a page that uses it in the preview, and
// the structure follows the preview. A template of products, collections or policies is shown with
// one of them: the page seen last, else the first there is, else one the merchant picks.
import { POLICY_TYPES } from '@sb/contracts';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ReplaceIcon } from 'lucide-react';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type MeStore, policiesQuery, themeTemplatesQuery } from '../api.ts';
import { CollectionPicker } from '../catalog/collection-picker.tsx';
import { ProductPicker } from '../catalog/product-picker.tsx';
import { useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';

/** The page of each template that is the same in every store. */
const FIXED_PAGES: Readonly<Record<string, string>> = {
  index: '/',
  'list-collections': '/collections',
  search: '/search',
  cart: '/cart',
  password: '/password',
  // No page of the store has this address.
  '404': '/404',
};

const RESOURCES = ['product', 'collection'] as const;
type Resource = (typeof RESOURCES)[number];
const ADDRESSES: Readonly<Record<Resource, string>> = {
  product: '/products',
  collection: '/collections',
};

const resourceOf = (template: string): Resource | null =>
  RESOURCES.find((resource) => resource === template) ?? null;

export interface TemplateSwitcherProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
  /** The template in the preview. */
  readonly template: string;
  readonly nameOf: (template: string) => string;
  /** The page of a template the preview has shown last. */
  readonly lastPageOf: (template: string) => string | undefined;
  readonly onOpen: (path: string) => void;
}

export function TemplateSwitcher({
  api,
  store,
  themeId,
  template,
  nameOf,
  lastPageOf,
  onOpen,
}: TemplateSwitcherProps): JSX.Element {
  const t = useTranslations('admin.editor');
  const storeId = store.id;
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const templates = useQuery(themeTemplatesQuery(api, storeId, themeId));
  const policies = useQuery({
    ...policiesQuery(api, storeId),
    enabled: can(store, 'content:read'),
  });
  const [picking, setPicking] = useState<Resource | null>(null);
  const writtenPolicy = POLICY_TYPES.find((type) =>
    policies.data?.data.some((policy) => policy.type === type && policy.isWritten),
  );

  /** Opens the first resource shoppers can see, or asks for one. */
  const first = useMutation({
    mutationFn: async (resource: Resource): Promise<string | null> => {
      const params = { storeId };
      if (resource === 'product') {
        const { data } = await api.listProducts({
          params,
          query: { limit: 1, sort: 'title', status: 'active', expand: undefined },
        });
        return data[0]?.handle ?? null;
      }
      const { data } = await api.listCollections({ params, query: { limit: 25, sort: 'title' } });
      return data.find(({ published }) => published)?.handle ?? null;
    },
    meta: { failures: 'local' },
    onSuccess: (handle, resource) => {
      if (handle === null) setPicking(resource);
      else onOpen(`${ADDRESSES[resource]}/${handle}`);
    },
    onError: (error) => {
      toast({ title: t('openFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  /** The page to show a template with, or what to find one of; `null` when there is none yet. */
  const pageOf = (key: string): { path: string } | { resource: Resource } | null => {
    const path =
      lastPageOf(key) ??
      FIXED_PAGES[key] ??
      (key === 'policy' && writtenPolicy !== undefined ? `/policies/${writtenPolicy}` : undefined);
    if (path !== undefined) return { path };
    const of = resourceOf(key);
    return of === null ? null : { resource: of };
  };

  const open = (key: string) => {
    const page = pageOf(key);
    if (page === null) return;
    if ('path' in page) onOpen(page.path);
    else first.mutate(page.resource);
  };

  const keys = (templates.data?.data ?? [])
    .map(({ key }) => key)
    .filter((key) => !key.startsWith('group.'));
  // The one in the preview is always a choice, whatever the list says.
  const shown = keys.includes(template) ? keys : [template, ...keys];
  const resource = resourceOf(template);
  const pickerProps = {
    api,
    storeId,
    open: true,
    onOpenChange: (stays: boolean) => {
      if (!stays) setPicking(null);
    },
    chosen: new Set<string>(),
    multiple: false,
    visibleOnly: true,
    confirmLabel: t('showInPreview'),
  };
  return (
    <div className="flex items-center gap-1">
      <Select value={template} onValueChange={open}>
        <SelectTrigger aria-label={t('template')} className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {shown.map((key) => {
            const available = key === template || pageOf(key) !== null;
            return (
              <SelectItem key={key} value={key} disabled={!available}>
                {available ? nameOf(key) : t('noPageYet', { template: nameOf(key) })}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      {resource === null ? null : (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(`choose.${resource}`)}
          title={t(`choose.${resource}`)}
          onClick={() => {
            setPicking(resource);
          }}
        >
          <ReplaceIcon aria-hidden />
        </Button>
      )}
      {picking === 'product' ? (
        <ProductPicker
          {...pickerProps}
          title={t('choose.product')}
          onConfirm={([product]) => {
            if (product !== undefined) onOpen(`${ADDRESSES.product}/${product.handle}`);
          }}
        />
      ) : null}
      {picking === 'collection' ? (
        <CollectionPicker
          {...pickerProps}
          title={t('choose.collection')}
          onConfirm={([collection]) => {
            if (collection !== undefined) onOpen(`${ADDRESSES.collection}/${collection.handle}`);
          }}
        />
      ) : null}
    </div>
  );
}
