import { defineSection, editable, s } from '@sb/theme-sdk';

import { CollectionGrid } from '../components/collection-card.tsx';
import { columns } from '../settings.ts';
import { t } from '../text.ts';

/** The page of every collection (`/collections`). */
export const collectionGrid = defineSection({
  type: 'collection-grid',
  name: 'sections.collectionGrid.name',
  templates: ['list-collections'],
  maxPerTemplate: 1,
  settings: {
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    columns: columns('3'),
  },
  presets: [{ name: 'sections.collectionGrid.name' }],
  async loader({ storefront }) {
    return storefront.collections.all({ limit: 100 });
  },
  Component: ({ settings, data }) => (
    <section className="section">
      <div className="page-width">
        <div className="section__header">
          <h1 {...editable('heading')}>{settings.heading ?? t('collection.listTitle')}</h1>
        </div>
        {data === null || data.length === 0 ? (
          <p>{t('collection.noCollections')}</p>
        ) : (
          <CollectionGrid collections={data} columns={settings.columns} />
        )}
      </div>
    </section>
  ),
});
