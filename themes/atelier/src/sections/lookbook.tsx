import { colorScheme, ProductGrid } from '@sb/theme-base/kit';
import {
  css,
  defineSection,
  editable,
  editableAttributes,
  Image,
  RichText,
  s,
} from '@sb/theme-sdk';

/** A picture beside the products that are in it. */
export const lookbook = defineSection({
  type: 'lookbook',
  name: 'sections.lookbook.name',
  category: 'products',
  maxPerTemplate: 5,
  settings: {
    image: s.image({ label: 'settings.image' }),
    heading: s.text({ label: 'settings.heading', maxLength: 120 }),
    text: s.richtext({ label: 'settings.text', maxLength: 1_000 }),
    products: s.productList({ label: 'sections.lookbook.settings.products', max: 4 }),
    mirrored: s.checkbox({ label: 'sections.lookbook.settings.mirrored' }),
    colorScheme: colorScheme(),
  },
  presets: [
    { name: 'sections.lookbook.name' },
    {
      name: 'presets.lookbook',
      settings: { heading: 'placeholders.lookbookHeading', text: 'placeholders.lookbookText' },
    },
  ],
  async loader({ settings, storefront }) {
    return settings.products.length === 0 ? [] : storefront.products.list(settings.products);
  },
  Component: ({ settings, data }) => {
    const products = data ?? [];
    const empty =
      settings.image === null &&
      settings.heading === null &&
      settings.text === null &&
      products.length === 0;
    return empty ? null : (
      <section
        className="section"
        data-scheme={settings.colorScheme}
        {...editableAttributes({ 'data-scheme': 'colorScheme' })}
      >
        <div className="page-width lookbook" data-mirrored={settings.mirrored ? '' : undefined}>
          {settings.image === null ? null : (
            <div className="lookbook__media">
              <Image image={settings.image} sizes="(min-width: 48em) 50vw, 100vw" />
            </div>
          )}
          <div className="lookbook__side">
            {settings.heading === null ? null : (
              <h2 {...editable('heading')}>{settings.heading}</h2>
            )}
            <RichText html={settings.text} className="rte" setting="text" />
            {products.length === 0 ? null : <ProductGrid products={products} columns="2" />}
          </div>
        </div>
      </section>
    );
  },
  styles: css`
    .lookbook {
      display: grid;
      gap: 2rem;
    }
    .lookbook__media {
      overflow: hidden;
      border-radius: var(--radius);
    }
    .lookbook__media img {
      inline-size: 100%;
      block-size: 100%;
      object-fit: cover;
    }
    .lookbook__side {
      display: grid;
      gap: 1.5rem;
      align-content: center;
    }
    .lookbook__side > * {
      margin: 0;
    }
    @media (min-width: 48em) {
      .lookbook {
        grid-template-columns: 1fr 1fr;
        gap: 4rem;
      }
      .lookbook[data-mirrored] .lookbook__media {
        order: 1;
      }
    }
  `,
});
