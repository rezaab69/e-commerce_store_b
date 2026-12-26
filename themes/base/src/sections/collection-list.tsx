import { defineSection, editable, editableAttributes, s } from '@sb/theme-sdk';

import { CollectionGrid } from '../components/collection-card.tsx';
import { colorScheme, columns } from '../settings.ts';
import { t } from '../text.ts';

/** Collections the merchant picks, or the store's first ones while none is picked. */
export const collectionList = defineSection({
  type: 'collection-list',
  name: 'sections.collectionList.name',
  category: 'products',
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    collections: s.collectionList({ label: 'settings.collections', max: 12 }),
    columns: columns('3'),
    colorScheme: colorScheme(),
  },
  presets: [{ name: 'sections.collectionList.name' }],
  async loader({ settings, storefront }) {
    return settings.collections.length === 0
      ? storefront.collections.all({ limit: Number(settings.columns) * 2 })
      : storefront.collections.list(settings.collections);
  },
  Component: ({ settings, data }) =>
    data === null || data.length === 0 ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width">
          <div className="section__header">
            <h2 {...editable('heading')}>{settings.heading ?? t('collection.listTitle')}</h2>
          </div>
          <CollectionGrid collections={data} columns={settings.columns} />
        </div>
      </section>
    ),
});
