// A small theme for the SDK's tests: global settings with a style preset and color schemes, a
// header that only the header group accepts, a hero, a section with a loader, a product section
// with blocks, and a section of blocks with limits. Its components render settings, never literal
// text.
import {
  Block,
  defineBlock,
  defineSection,
  defineTheme,
  Image,
  Link,
  Price,
  RichText,
  s,
} from '../../src/index.ts';

const headingBlock = defineBlock({
  type: 'heading',
  name: 'blocks.heading.name',
  settings: {
    text: s.text({ label: 'Text', default: 'Heading', maxLength: 120 }),
    size: s.segmented({ label: 'Size', options: ['small', 'medium', 'large'], default: 'medium' }),
  },
});

export const buttonBlock = defineBlock({
  type: 'button',
  name: 'blocks.button.name',
  limit: 2,
  settings: {
    label: s.text({ label: 'Label', default: 'Shop now' }),
    link: s.link({ label: 'Link' }),
    style: s.select({
      label: 'Style',
      options: [
        { value: 'primary', label: 'Primary' },
        { value: 'secondary', label: 'Secondary' },
      ],
    }),
  },
});

const textBlock = defineBlock({
  type: 'text',
  name: 'blocks.text.name',
  settings: { body: s.richtext({ label: 'Text' }) },
});

const header = defineSection({
  type: 'header',
  name: 'sections.header.name',
  templates: ['group.header'],
  maxPerTemplate: 1,
  settings: {
    logo: s.image({ label: 'Logo' }),
    menu: s.menu({ label: 'Menu' }),
    sticky: s.checkbox({ label: 'Sticky', default: true }),
  },
  Component: ({ settings }) => (
    <header data-sticky={settings.sticky}>
      <Image image={settings.logo} sizes="10rem" priority />
    </header>
  ),
});

export const hero = defineSection({
  type: 'hero',
  name: 'sections.hero.name',
  maxBlocks: 4,
  blocks: [headingBlock, buttonBlock, textBlock],
  settings: {
    image: s.image({ label: 'Image' }),
    height: s.range({ label: 'Height', min: 20, max: 100, step: 5, unit: 'vh', default: 60 }),
    alignment: s.alignment({ label: 'Alignment', default: 'center' }),
    overlay: s.checkbox({ label: 'Overlay' }),
    overlayOpacity: s.range({
      label: 'Overlay opacity',
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.3,
      visibleIf: { setting: 'overlay', equals: true },
    }),
    scheme: s.colorScheme({ label: 'Color scheme', default: 'scheme-1' }),
    video: s.videoUrl({ label: 'Video' }),
  },
  presets: [
    {
      name: 'Hero',
      settings: { height: 70 },
      blocks: [{ type: 'heading', settings: { text: 'Welcome' } }, { type: 'button' }],
    },
  ],
  Component: ({ settings, blocks }) => (
    <section data-align={settings.alignment}>
      <Image image={settings.image} sizes="100vw" priority />
      {blocks.map((block) => {
        switch (block.type) {
          case 'heading':
            return (
              <Block key={block.id} block={block}>
                {block.settings.text}
              </Block>
            );
          case 'button':
            return (
              <Block key={block.id} block={block} as="p">
                <Link to={block.settings.link}>{block.settings.label}</Link>
              </Block>
            );
          case 'text':
            return null;
        }
      })}
    </section>
  ),
});

export const featuredCollection = defineSection({
  type: 'featured-collection',
  name: 'sections.featuredCollection.name',
  maxPerTemplate: 5,
  settings: {
    heading: s.text({ label: 'Heading', default: 'Featured products' }),
    collection: s.collection({ label: 'Collection' }),
    count: s.range({ label: 'Products to show', min: 2, max: 12, step: 1, default: 4 }),
    columns: s.select({ label: 'Columns on desktop', options: ['2', '3', '4'], default: '4' }),
  },
  presets: [{ name: 'Featured collection' }],
  async loader({ settings, storefront }) {
    if (settings.collection === null) return { products: [] };
    return {
      products: await storefront.collections.products(settings.collection, {
        limit: settings.count,
      }),
    };
  },
  Component: ({ settings, data }) => (
    <section>
      <h2>{settings.heading}</h2>
      <ul data-columns={settings.columns}>
        {(data?.products ?? []).map((product) => (
          <li key={product.id}>
            <Link to={`/products/${product.handle}`}>{product.title}</Link>
            <Price price={product.price} compareAtPrice={product.compareAtPrice} />
          </li>
        ))}
      </ul>
    </section>
  ),
});

export const productMain = defineSection({
  type: 'product-main',
  name: 'sections.productMain.name',
  templates: ['product'],
  maxPerTemplate: 1,
  blocks: [headingBlock, textBlock, buttonBlock],
  settings: {
    galleryLayout: s.select({ label: 'Gallery', options: ['stacked', 'thumbnails'] }),
    showVendor: s.checkbox({ label: 'Show vendor' }),
    related: s.productList({ label: 'Related products', max: 4 }),
  },
  async loader({ route, storefront }) {
    if (route.resource?.type !== 'product') return null;
    return storefront.products.get({ id: route.resource.id });
  },
  Component: ({ data }) =>
    data === null ? null : (
      <article>
        <h1>{data.title}</h1>
        <RichText html={data.descriptionHtml} />
      </article>
    ),
});

export const richText = defineSection({
  type: 'rich-text',
  name: 'sections.richText.name',
  templates: ['index', 'page', 'group.footer'],
  blocks: [headingBlock, textBlock],
  settings: {
    width: s.spacing({ label: 'Padding' }),
    accent: s.color({ label: 'Accent' }),
    font: s.font({ label: 'Font' }),
    page: s.page({ label: 'Page' }),
    blog: s.blog({ label: 'Blog' }),
    product: s.product({ label: 'Product' }),
    collections: s.collectionList({ label: 'Collections' }),
    note: s.textarea({ label: 'Note' }),
    embed: s.html({ label: 'Embed' }),
    rating: s.number({ label: 'Rating', min: 0, max: 5, step: 0.5 }),
  },
  Component: ({ blocks }) => (
    <div>
      {blocks.map((block) =>
        block.type === 'heading' ? (
          <h2 key={block.id} {...block.attributes}>
            {block.settings.text}
          </h2>
        ) : (
          <Block key={block.id} block={block}>
            <RichText html={null} />
          </Block>
        ),
      )}
    </div>
  ),
});

export const theme = defineTheme({
  name: 'fixture',
  version: '2.1.0',
  colorSchemes: ['scheme-1', 'scheme-2'],
  settings: {
    accent: s.color({ label: 'Accent', group: 'colors', default: '#1d4ed8' }),
    scheme: s.colorScheme({ label: 'Scheme', group: 'colors', default: 'scheme-1' }),
    bodyFont: s.font({ label: 'Body font', group: 'typography', default: 'inter' }),
    pageWidth: s.range({
      label: 'Page width',
      group: 'layout',
      min: 60,
      max: 120,
      step: 10,
      unit: 'rem',
      default: 80,
    }),
    logo: s.image({ label: 'Logo', group: 'brand' }),
  },
  stylePresets: [{ name: 'Night', settings: { accent: '#f59e0b', scheme: 'scheme-2' } }],
  sections: [header, hero, featuredCollection, productMain, richText],
  migrations: {
    2: (instance) => ({
      settings: Object.fromEntries(
        Object.entries(instance.settings).map(([key, value]) => [
          key === 'width' ? 'pageWidth' : key,
          value,
        ]),
      ),
      templates: instance.templates,
    }),
  },
});
