// What the admin calls a theme's templates and section groups.
import type { Messages } from '@sb/i18n';
import { useTranslations } from 'use-intl';

/** The message that names each template type. */
const TEMPLATE_NAMES: Readonly<
  Record<string, keyof Messages['admin']['editor']['templates'] | undefined>
> = {
  index: 'index',
  product: 'product',
  'list-collections': 'listCollections',
  collection: 'collection',
  search: 'search',
  page: 'page',
  blog: 'blog',
  article: 'article',
  policy: 'policy',
  cart: 'cart',
  password: 'password',
  '404': 'notFound',
};

export function useTemplateNames(): (template: string) => string {
  const t = useTranslations('admin.editor');
  return (template) => {
    const [type = '', alternate] = template.split('.');
    const key = TEMPLATE_NAMES[type];
    // A type this version of the admin does not know keeps its own name.
    const name = key === undefined ? type : t(`templates.${key}`);
    return alternate === undefined ? name : t('alternate', { type: name, name: alternate });
  };
}
