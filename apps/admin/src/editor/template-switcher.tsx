// Which template is edited (P5.2.5): choosing one opens a page that uses it in the preview, and
// the structure follows the preview. A template of products, collections, pages, blogs, articles or
// policies is shown with one of them: the page seen last, else the first there is, else one the
// merchant picks. An alternate template (THM-010) is shown with any of its kind.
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
import { ContentPicker } from '../content/content-picker.tsx';
import { useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { AlternateTemplates } from './alternate-templates.tsx';
import { type AlternateType, alternateTypeOf, pathWithTemplate } from './preview-template.ts';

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

type Resource = AlternateType;

/** What the merchant picks to see a template with; articles are found through their blog. */
const PICKED = ['product', 'collection', 'page', 'blog'] as const;
type Picked = (typeof PICKED)[number];

const isPicked = (resource: Resource): resource is Picked =>
  PICKED.some((candidate) => candidate === resource);

export interface TemplateSwitcherProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
  /** The template in the preview. */
  readonly template: string;
  readonly nameOf: (template: string) => string;
  /** The page of a template the preview has shown last. */
  readonly lastPageOf: (template: string) => string | undefined;
  /** The page in the preview. */
  readonly page: string;
  readonly editable: boolean;
  readonly onOpen: (path: string) => void;
}

export function TemplateSwitcher({
  api,
  store,
  themeId,
  template,
  nameOf,
  lastPageOf,
  page,
  editable,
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
  /** What is being picked, to show the template with. */
  const [picking, setPicking] = useState<{ resource: Picked; template: string } | null>(null);
  const writtenPolicy = POLICY_TYPES.find((type) =>
    policies.data?.data.some((policy) => policy.type === type && policy.isWritten),
  );

  /** The address of the first resource shoppers can see; `null` when there is none. */
  const firstOf = async (resource: Resource): Promise<string | null> => {
    const params = { storeId };
    switch (resource) {
      case 'product': {
        const { data } = await api.listProducts({
          params,
          query: { limit: 1, sort: 'title', status: 'active', expand: undefined },
        });
        return data[0] === undefined ? null : `/products/${data[0].handle}`;
      }
      case 'collection': {
        const { data } = await api.listCollections({ params, query: { limit: 25, sort: 'title' } });
        const shown = data.find(({ published }) => published);
        return shown === undefined ? null : `/collections/${shown.handle}`;
      }
      case 'page': {
        const { data } = await api.listPages({ params, query: { limit: 25, sort: 'title' } });
        const shown = data.find(({ publishedAt }) => publishedAt !== null);
        return shown === undefined ? null : `/pages/${shown.handle}`;
      }
      case 'blog': {
        const { data } = await api.listBlogs({ params });
        return data[0] === undefined ? null : `/blogs/${data[0].handle}`;
      }
      case 'article': {
        const { data: blogs } = await api.listBlogs({ params });
        for (const blog of blogs.filter(({ articlesCount }) => articlesCount > 0)) {
          const { data } = await api.listArticles({
            params: { ...params, blogId: blog.id },
            query: { limit: 25 },
          });
          const shown = data.find(({ publishedAt }) => publishedAt !== null);
          if (shown !== undefined) return `/blogs/${blog.handle}/${shown.handle}`;
        }
        return null;
      }
    }
  };

  /** Opens the first resource of the template's kind, or asks for one. */
  const first = useMutation({
    mutationFn: ({ resource }: { readonly resource: Resource; readonly template: string }) =>
      firstOf(resource),
    meta: { failures: 'local' },
    onSuccess: (path, { resource, template: wanted }) => {
      if (path !== null) onOpen(pathWithTemplate(path, wanted));
      else if (isPicked(resource)) setPicking({ resource, template: wanted });
      else toast({ title: t('openFailed'), description: t('noArticles'), tone: 'danger' });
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
    const of = alternateTypeOf(key);
    return of === null ? null : { resource: of };
  };

  const open = (key: string) => {
    const found = pageOf(key);
    if (found === null) return;
    if ('path' in found) onOpen(found.path);
    else first.mutate({ resource: found.resource, template: key });
  };

  const keys = (templates.data?.data ?? [])
    .map(({ key }) => key)
    .filter((key) => !key.startsWith('group.'));
  // The one in the preview is always a choice, whatever the list says.
  const shown = keys.includes(template) ? keys : [template, ...keys];
  const type = alternateTypeOf(template);
  const resource = type !== null && isPicked(type) ? type : null;
  const picked = (path: string) => {
    if (picking !== null) onOpen(pathWithTemplate(path, picking.template));
    setPicking(null);
  };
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
            setPicking({ resource, template });
          }}
        >
          <ReplaceIcon aria-hidden />
        </Button>
      )}
      {type === null || !editable ? null : (
        <AlternateTemplates
          api={api}
          storeId={storeId}
          themeId={themeId}
          type={type}
          template={template}
          nameOf={nameOf}
          onShow={(key) => {
            onOpen(pathWithTemplate(page, key));
          }}
        />
      )}
      {picking?.resource === 'product' ? (
        <ProductPicker
          {...pickerProps}
          title={t('choose.product')}
          onConfirm={([product]) => {
            if (product !== undefined) picked(`/products/${product.handle}`);
          }}
        />
      ) : null}
      {picking?.resource === 'collection' ? (
        <CollectionPicker
          {...pickerProps}
          title={t('choose.collection')}
          onConfirm={([collection]) => {
            if (collection !== undefined) picked(`/collections/${collection.handle}`);
          }}
        />
      ) : null}
      {picking?.resource === 'page' || picking?.resource === 'blog' ? (
        <ContentPicker
          api={api}
          storeId={storeId}
          kind={picking.resource}
          open
          onOpenChange={pickerProps.onOpenChange}
          onConfirm={({ handle }) => {
            picked(`/${picking.resource}s/${handle}`);
          }}
        />
      ) : null}
    </div>
  );
}
