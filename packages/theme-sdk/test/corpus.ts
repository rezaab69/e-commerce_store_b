// The template validation corpus (testing strategy §5.7; P3-WP1 Verify), against the fixture theme:
// documents that must be accepted, and one or more of each class of invalid document with the
// path-level issues it must be rejected with.
import type { TemplateIssue } from '../src/document/validate.ts';

const SUFFIX = '01h455vb4pex5vsknk084sn02q';
export const IDS = {
  media: `med_${SUFFIX}`,
  product: `prod_${SUFFIX}`,
  otherProduct: `prod_01h455vb4pex5vsknk084sn02r`,
  collection: `col_${SUFFIX}`,
  menu: `menu_${SUFFIX}`,
  page: `page_${SUFFIX}`,
} as const;

export interface ValidCase {
  readonly name: string;
  readonly key: string;
  readonly document: unknown;
}

export interface InvalidCase extends ValidCase {
  /** Every issue, in the order the validator reports them. */
  readonly issues: readonly TemplateIssue[];
}

const doc = (sections: Record<string, unknown>, order = Object.keys(sections)) => ({
  schemaVersion: 1,
  sections,
  order,
});

export const VALID: readonly ValidCase[] = [
  { name: 'an empty template', key: 'index', document: doc({}) },
  {
    name: 'a home page using every default',
    key: 'index',
    document: doc({ hero: { type: 'hero' }, featured: { type: 'featured-collection' } }),
  },
  {
    name: 'a home page with sections and blocks the merchant named',
    key: 'index',
    document: doc({
      hero: {
        type: 'hero',
        name: 'Winter sale',
        blocks: { title: { type: 'heading', name: 'Big title' } },
        blockOrder: ['title'],
      },
    }),
  },
  {
    name: 'a home page with settings, blocks and hidden instances',
    key: 'index',
    document: doc({
      hero: {
        type: 'hero',
        settings: {
          image: { mediaId: IDS.media, alt: 'Lanterns at dusk', focalPoint: { x: 0.3, y: 0.6 } },
          height: 85,
          alignment: 'start',
          overlay: true,
          overlayOpacity: 0.4,
          scheme: 'scheme-2',
          video: 'https://www.youtube.com/watch?v=abc',
        },
        blocks: {
          title: { type: 'heading', settings: { text: 'Light up', size: 'large' } },
          shop: { type: 'button', settings: { link: { type: 'collection', id: IDS.collection } } },
          about: {
            type: 'button',
            settings: { link: { type: 'url', url: '/pages/about' }, style: 'secondary' },
          },
          old: { type: 'text', disabled: true },
        },
        blockOrder: ['title', 'shop', 'about', 'old'],
      },
      featured: {
        type: 'featured-collection',
        settings: { collection: IDS.collection, count: 8, columns: '3', heading: '' },
      },
      notes: {
        type: 'rich-text',
        disabled: true,
        settings: {
          width: 'xl',
          accent: '#ff0080',
          font: 'playfair-display',
          page: IDS.page,
          collections: [IDS.collection],
          rating: 4.5,
        },
      },
    }),
  },
  {
    name: 'an alternate product template',
    key: 'product.sale',
    document: doc({
      main: {
        type: 'product-main',
        settings: {
          galleryLayout: 'thumbnails',
          showVendor: true,
          related: [IDS.product, IDS.otherProduct],
        },
        blocks: { title: { type: 'heading' } },
        blockOrder: ['title'],
      },
    }),
  },
  {
    name: 'the header group',
    key: 'group.header',
    document: doc({
      header: { type: 'header', settings: { menu: IDS.menu, logo: { mediaId: IDS.media } } },
    }),
  },
  {
    name: 'a section allowed in the footer group',
    key: 'group.footer',
    document: doc({ notes: { type: 'rich-text' } }),
  },
  {
    name: 'sections and blocks with a style of their own, and locked ones (ADR-031)',
    key: 'index',
    document: doc({
      hero: {
        type: 'hero',
        locked: true,
        style: {
          base: { paddingBlockStart: '24px', color: 'theme:accent' },
          mobile: { hidden: true },
          parts: { '@headings': { hover: { opacity: 50 } } },
          animation: { name: 'fade' },
        },
        blocks: { title: { type: 'heading', locked: false, style: { css: 'color: red' } } },
        blockOrder: ['title'],
      },
    }),
  },
  {
    name: 'exactly the per-template maximum of a section',
    key: 'index',
    document: doc(
      Object.fromEntries(
        ['a', 'b', 'c', 'd', 'e'].map((id) => [id, { type: 'featured-collection' }]),
      ),
    ),
  },
];

export const INVALID: readonly InvalidCase[] = [
  // The document's shape.
  {
    name: 'not an object',
    key: 'index',
    document: [],
    issues: [{ path: '', code: 'invalid_shape' }],
  },
  {
    name: 'a newer format than the SDK knows',
    key: 'index',
    document: { schemaVersion: 2, sections: {}, order: [] },
    issues: [{ path: '/schemaVersion', code: 'unsupported_schema_version' }],
  },
  {
    name: 'no format version',
    key: 'index',
    document: { sections: {}, order: [] },
    issues: [{ path: '/schemaVersion', code: 'unsupported_schema_version' }],
  },
  {
    name: 'a key the format does not have',
    key: 'index',
    document: { ...doc({}), theme: 'base' },
    issues: [{ path: '/theme', code: 'unknown_key' }],
  },
  {
    name: 'an instance key outside the allowed characters',
    key: 'index',
    document: doc({ 'hero banner': { type: 'hero' } }),
    issues: [{ path: '/sections/hero banner', code: 'invalid_shape' }],
  },
  {
    name: 'a section without a type, and a block with an unknown key',
    key: 'index',
    document: doc({
      a: { settings: {} },
      b: { type: 'hero', blocks: { x: { type: 'heading', hidden: true } }, blockOrder: ['x'] },
    }),
    issues: [
      { path: '/sections/a/type', code: 'invalid_shape' },
      { path: '/sections/b/blocks/x/hidden', code: 'unknown_key' },
    ],
  },
  {
    name: 'a key that is no template',
    key: 'checkout',
    document: doc({}),
    issues: [{ path: '', code: 'invalid_template_key', params: { key: 'checkout' } }],
  },
  // Order arrays.
  {
    name: 'a section missing from the order, an unknown key and a duplicate in it',
    key: 'index',
    document: doc({ a: { type: 'hero' }, b: { type: 'hero' } }, ['a', 'ghost', 'a']),
    issues: [
      { path: '/order/1', code: 'unknown_in_order' },
      { path: '/order/2', code: 'duplicate_in_order' },
      { path: '/order', code: 'missing_from_order', params: { key: 'b' } },
    ],
  },
  {
    name: 'a block missing from its section’s order',
    key: 'index',
    document: doc({ a: { type: 'hero', blocks: { t: { type: 'heading' } } } }),
    issues: [{ path: '/sections/a/blockOrder', code: 'missing_from_order', params: { key: 't' } }],
  },
  // Sections and blocks against the manifest.
  {
    name: 'an unknown section',
    key: 'index',
    document: doc({ a: { type: 'slideshow' } }),
    issues: [{ path: '/sections/a/type', code: 'unknown_section', params: { type: 'slideshow' } }],
  },
  {
    name: 'a product section on the home page',
    key: 'index',
    document: doc({ a: { type: 'product-main' } }),
    issues: [
      { path: '/sections/a/type', code: 'section_not_allowed', params: { type: 'product-main' } },
    ],
  },
  {
    name: 'a page section in the header group',
    key: 'group.header',
    document: doc({ a: { type: 'hero' } }),
    issues: [{ path: '/sections/a/type', code: 'section_not_allowed', params: { type: 'hero' } }],
  },
  {
    name: 'a header outside the header group',
    key: 'index',
    document: doc({ a: { type: 'header' } }),
    issues: [{ path: '/sections/a/type', code: 'section_not_allowed', params: { type: 'header' } }],
  },
  {
    name: 'more of a section than it allows per template',
    key: 'index',
    document: doc(
      Object.fromEntries(
        ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => [id, { type: 'featured-collection' }]),
      ),
    ),
    issues: [
      {
        path: '/sections/f',
        code: 'too_many_of_type',
        params: { type: 'featured-collection', maximum: 5 },
      },
    ],
  },
  {
    name: 'more sections than a template allows',
    key: 'index',
    document: doc(
      Object.fromEntries(Array.from({ length: 26 }, (_, n) => [`s${String(n)}`, { type: 'hero' }])),
    ),
    issues: [{ path: '/sections', code: 'too_many_sections', params: { maximum: 25 } }],
  },
  {
    name: 'an unknown block, and a block the section does not accept',
    key: 'index',
    document: doc({
      a: {
        type: 'rich-text',
        blocks: { x: { type: 'map' }, y: { type: 'button' } },
        blockOrder: ['x', 'y'],
      },
    }),
    issues: [
      { path: '/sections/a/blocks/x/type', code: 'unknown_block', params: { type: 'map' } },
      { path: '/sections/a/blocks/y/type', code: 'block_not_allowed', params: { type: 'button' } },
    ],
  },
  {
    name: 'more blocks than the section allows',
    key: 'index',
    document: doc({
      a: {
        type: 'hero',
        blocks: Object.fromEntries(
          ['a', 'b', 'c', 'd', 'e'].map((id) => [id, { type: 'heading' }]),
        ),
        blockOrder: ['a', 'b', 'c', 'd', 'e'],
      },
    }),
    issues: [{ path: '/sections/a/blocks', code: 'too_many_blocks', params: { maximum: 4 } }],
  },
  {
    name: 'more of a block than it allows per section',
    key: 'index',
    document: doc({
      a: {
        type: 'hero',
        blocks: { a: { type: 'button' }, b: { type: 'button' }, c: { type: 'button' } },
        blockOrder: ['a', 'b', 'c'],
      },
    }),
    issues: [
      {
        path: '/sections/a/blocks/c',
        code: 'too_many_of_type',
        params: { type: 'button', maximum: 2 },
      },
    ],
  },
  // Settings.
  {
    name: 'a setting the section does not declare',
    key: 'index',
    document: doc({ a: { type: 'hero', settings: { subtitle: 'x' } } }),
    issues: [{ path: '/sections/a/settings/subtitle', code: 'unknown_setting' }],
  },
  {
    name: 'values out of range, off the step, not an option and of the wrong type',
    key: 'index',
    document: doc({
      a: {
        type: 'hero',
        settings: { height: 120, overlayOpacity: 0.35, alignment: 'left', overlay: 'yes' },
      },
    }),
    issues: [
      { path: '/sections/a/settings/height', code: 'too_big', params: { maximum: 100 } },
      { path: '/sections/a/settings/overlayOpacity', code: 'not_on_step', params: { step: 0.1 } },
      { path: '/sections/a/settings/alignment', code: 'not_an_option' },
      { path: '/sections/a/settings/overlay', code: 'invalid_type' },
    ],
  },
  {
    name: 'a color scheme the theme does not declare, and a video from another host',
    key: 'index',
    document: doc({
      a: { type: 'hero', settings: { scheme: 'scheme-9', video: 'https://videos.example.com/1' } },
    }),
    issues: [
      { path: '/sections/a/settings/scheme', code: 'not_an_option' },
      { path: '/sections/a/settings/video', code: 'host_not_allowed' },
    ],
  },
  {
    name: 'an image that is another kind of resource',
    key: 'index',
    document: doc({ a: { type: 'hero', settings: { image: { mediaId: IDS.product } } } }),
    issues: [{ path: '/sections/a/settings/image/mediaId', code: 'invalid_format' }],
  },
  {
    name: 'a script address in a block’s link',
    key: 'index',
    document: doc({
      a: {
        type: 'hero',
        blocks: {
          b: { type: 'button', settings: { link: { type: 'url', url: 'javascript:alert(1)' } } },
        },
        blockOrder: ['b'],
      },
    }),
    issues: [{ path: '/sections/a/blocks/b/settings/link/url', code: 'invalid_format' }],
  },
  {
    name: 'text longer than its setting allows',
    key: 'index',
    document: doc({
      a: {
        type: 'hero',
        blocks: { t: { type: 'heading', settings: { text: 'x'.repeat(121) } } },
        blockOrder: ['t'],
      },
    }),
    issues: [
      { path: '/sections/a/blocks/t/settings/text', code: 'too_long', params: { maximum: 120 } },
    ],
  },
  {
    name: 'too many products, and a duplicate, in lists',
    key: 'product',
    document: doc({
      a: {
        type: 'product-main',
        settings: {
          related: [
            IDS.product,
            IDS.otherProduct,
            `prod_01h455vb4pex5vsknk084sn02s`,
            `prod_01h455vb4pex5vsknk084sn02t`,
            `prod_01h455vb4pex5vsknk084sn02v`,
          ],
        },
      },
      b: { type: 'rich-text', settings: { collections: [IDS.collection, IDS.collection] } },
    }),
    issues: [
      { path: '/sections/a/settings/related', code: 'too_many', params: { maximum: 4 } },
      { path: '/sections/b/type', code: 'section_not_allowed', params: { type: 'rich-text' } },
      { path: '/sections/b/settings/collections/1', code: 'duplicate' },
    ],
  },
  {
    name: 'styles with values that are not allowed',
    key: 'index',
    document: doc({
      a: {
        type: 'hero',
        style: { base: { gap: '900px', color: 'theme:scheme' }, css: '}' },
        blocks: { t: { type: 'heading', style: { hover: { position: 'fixed' } } } },
        blockOrder: ['t'],
      },
    }),
    issues: [
      { path: '/sections/a/style/base/gap', code: 'too_big', params: { maximum: 300 } },
      { path: '/sections/a/style/base/color', code: 'not_an_option' },
      { path: '/sections/a/style/css', code: 'invalid_format' },
      { path: '/sections/a/blocks/t/style/hover/position', code: 'unknown_key' },
    ],
  },
  {
    name: 'a resource identifier of the wrong kind',
    key: 'group.header',
    document: doc({ header: { type: 'header', settings: { menu: IDS.page } } }),
    issues: [{ path: '/sections/header/settings/menu', code: 'invalid_format' }],
  },
];
