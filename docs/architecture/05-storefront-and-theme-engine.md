# Storefront & Theme Engine

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [System architecture](01-system-architecture.md) · [UX & information architecture](../product/04-ux-and-information-architecture.md) · [ADR-006, ADR-018](../adr/0001-foundational-decisions.md)

This is the part of the platform that makes it a *store builder*: how a store's look is described as data, how that data becomes a fast page, and how merchants edit it visually without being able to break it.

## 1. Goals and constraints

| Goal | Consequence |
| --- | --- |
| A non-technical merchant can redesign pages safely (THM-005 to THM-007) | Pages are data — JSON templates of sections and blocks — validated against schemas; editing never touches code |
| Storefronts meet Core Web Vitals without merchant effort (NFR-PERF-01) | Server rendering, cacheable HTML, performance rules enforced on themes in CI |
| The preview is the truth (THM-006) | The editor previews the real storefront runtime in draft mode, not a simulation |
| One runtime serves every store (NFR-SCAL-01) | A multi-tenant storefront app resolves the store from the host and renders its published theme instance |
| Checkout integrity (NFR-SEC-04, NFR-SEC-09) | Checkout, order status and customer-account pages are first-party code that themes and custom code cannot alter |
| Themes can evolve without breaking stores (THM-015) | Versioned theme packages, additive schema changes, explicit migrations for breaking ones |

## 2. Concepts

```text
Theme (code package, versioned)
 └─ Theme manifest (generated: setting schemas, section and block schemas, presets, limits)

Theme instance (a store's configuration of a theme)        ← one is published per store
 ├─ Global settings            colors, typography, layout, logo …
 ├─ Section groups             group.header, group.footer   (shared by all pages)
 └─ Templates                  index, product, collection, page, …   (+ alternates such as product.sale)
     └─ Sections (ordered)     each: type, settings, blocks (ordered), name, disabled flag
         └─ Blocks             each: type, settings
```

- A **theme** is code: React components plus schemas. It defines *what can be configured*.
- A **theme instance** is data: the merchant's choices. It defines *what is configured*.
- The **runtime** combines the two for each request.

## 3. Theme packages

```text
themes/base/
  theme.ts                 defineTheme(): name, version, global setting schema, style presets, section registry
  sections/                one file per section: schema + optional loader + component
  blocks/                  reusable block definitions
  components/              shared presentational components (product card, price, …)
  templates/               default template documents installed with the theme
  locales/                 ICU message catalogs for theme text, one file per language
  styles/                  design tokens as CSS variables driven by global settings
```

The platform ships four first-party themes (THM-001, P5-WP8, P5-WP10): **Base**, an all-rounder and every store's first theme; **Atelier**, for a few things with a story, with serif headings, tall pictures and a centered header; **Bazaar**, for many products, with search always open, categories and offers first, and dense lists; and **Boutique**, for women's clothing, with tall pictures, colors and sizes in every list, a size guide, looks to shop from and a wish list kept in the shopper's browser. Atelier, Bazaar and Boutique share the base theme's sections, settings and styles through `@sb/theme-base/kit` (and `@sb/theme-base/kit/client` for what runs in the browser) and its text through `@sb/theme-base/locales`, and add a header, sections, looks and templates of their own. A change to the kit is therefore a change to every theme: additive, and a new minor version of each whose manifest it changes.

Themes may import only `@sb/theme-sdk`, React, their own files and, among first-party themes, `@sb/theme-base`. This is enforced by lint and is what keeps the option of third-party themes open (§17).

### 3.1 Defining a section

```tsx
// themes/base/src/sections/featured-collection.tsx
import { defineSection, Link, Price, s } from '@sb/theme-sdk';

export const featuredCollection = defineSection({
  type: 'featured-collection',
  name: 'sections.featuredCollection.name', // translation key
  maxPerTemplate: 5,

  settings: {
    heading:    s.text({ label: 'Heading', default: 'Featured products' }),
    collection: s.collection({ label: 'Collection' }),
    count:      s.range({ label: 'Products to show', min: 2, max: 12, step: 1, default: 4 }),
    columns:    s.select({ label: 'Columns on desktop', options: ['2', '3', '4'], default: '4' }),
  },

  presets: [{ name: 'Featured collection' }],

  // Runs on the server, within a time budget (2 s by default). Calls are cached and tagged.
  async loader({ settings, storefront }) {
    if (settings.collection === null) return { products: [] };
    return {
      products: await storefront.collections.products(settings.collection, { limit: settings.count }),
    };
  },

  // A server component by default. Settings and data are typed from the schema and the loader;
  // `data` is null when the loader failed or ran out of time, and the section renders its empty state.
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
```

Sections, blocks and the theme are named exports (the repository forbids default exports); the theme's entry module exports the result of `defineTheme` as `theme`. A setting with a default always has a value (`settings.heading` is `string`); one without may be empty (`settings.collection` is `string | null`). Image and link settings reach the component resolved (`StorefrontImage | null`, `ResolvedLink | null`); resource settings stay identifiers for the loader. A loader also gets the section's visible blocks with their settings (`blocks`), for a section whose blocks name what it shows. `defineTheme` checks the whole theme and builds its manifest, the JSON the platform stores per theme version; a theme's build writes it with `sb-theme-manifest` (`packages/theme-sdk/README.md`).

### 3.2 What the SDK provides

| Part | Purpose |
| --- | --- |
| `defineTheme`, `defineSection`, `defineBlock` | Declare schemas with inferred TypeScript types |
| Setting builders (`s.text`, `s.image`, …) | The catalog in §4 |
| Template schema and validator | Validates documents against a manifest; resolves defaults; migrates between schema versions. In `@sb/theme-sdk/document`, which has no React and serves the API and the editor too |
| Primitives: `Image`, `Money`, `Price`, `Link`, `RichText`, `Form` | Correct by construction: responsive images, locale-aware money, preview-aware links, sanitized rich text |
| Styles: `css`, and `styles` on `defineTheme` and `defineSection` | Plain CSS that reads the `--sb-*` custom properties of the global settings. The runtime joins the theme's and its sections' into one stylesheet per theme version and puts it in the document's head before any section streams in |
| Text: `locales`, `defaultLocale`, `translator<typeof en>()` | One ICU catalog per language, each with the default catalog's keys (`defineTheme` refuses one that differs). The translator's keys are checked when the theme compiles; the runtime formats messages in the store's locale and time zone and falls back to the default catalog |
| `currentStore()`, `storeMoney()`, `formatMoney()` | What a theme may show of the store: its name, for a header without a logo; an amount in the store's currency, and a price as text for a message or a name (P3-WP7) |
| Listings: `readListing`, `listingUrl`, `hasFilters`, `withoutFilters`, `LISTING_FIELDS`, `optionFieldValue`, `priceFieldValue` | A collection or search page's sort, filters and page, read from the route's query and written back into addresses and the fields of a GET form, prices as the store's locale writes them (P3-WP7). Themes never read or write the query themselves |
| Client (`@sb/theme-sdk/client`) | What a theme's client components import: `usePredictiveSearch`, which asks the store's `/search/suggest` once typing pauses, keeps its answers for the page's life and never shows an answer to words left behind (P3-WP7). The theme import rule allows it beside the main entry |
| Commerce hooks: `useCart` (P4-WP2, in `@sb/theme-sdk/client`), `useCustomer` (P4-WP3) | The only way themes touch dynamic shopper state. `useCart` shares one cart between a page's components: `add`, `setQuantity`, `remove`, `setNote`, `applyDiscountCode`, `removeDiscountCode`, and `open`, which shows the theme's drawer or else goes to `/cart`. Changes show at once and are sent one at a time; amounts are always the store's, never computed in the browser |
| `storefront` data client | Typed, cached, tagged access to the Storefront API for loaders. `collections.listing` and `search.products` (P3-WP7) take a listing: a refused cursor asks again from the first page, a collection's filters that cannot be applied ask again without them (`filtersUnavailable`), and search says `unavailable`. `products.reviews` answers a product's reviews and rating (P6-WP8) |
| `AppBlock` (P8-WP6) | Shows the app's block that an `app_block` setting names, in its frame (§15), and nothing when the store no longer has it |
| Editor attributes | Sections and blocks are wrapped with stable data attributes so the editor can select them. `editable(setting)`, `editableAttributes({ 'data-…': setting })` and the `setting` of `RichText` and `Link` mark, in draft mode only, where a setting shows, so that the preview shows its new value at once (§12.3, P5-WP3) |
| Runtime (`@sb/theme-sdk/runtime`) | For the storefront only: the render context the primitives read, running loaders within their budget, the tagging data client, marking sanitized HTML, and the sample store the playground and themes' tests render. Themes may not import it |

## 4. Setting types

| Type | Stored value | Editor input | Instant preview |
| --- | --- | --- | --- |
| `text`, `textarea` | String | Text field | Yes |
| `richtext` | Sanitized HTML from a restricted tag set | Inline rich-text editor | Yes |
| `number`, `range` | Number within bounds | Field, slider | As a global setting |
| `checkbox` | Boolean | Switch | As a global setting |
| `select`, `segmented` | One of the declared options | Dropdown, segmented control | As a global setting |
| `color` | Hex color (`#rrggbb` or `#rrggbbaa`); references to a scheme color come with the base theme's color schemes | Picker with contrast warning | As a global setting |
| `color_scheme` | Scheme identifier | Scheme picker | Yes |
| `font` | Identifier from the curated font catalog (`FONT_CATALOG` in `@sb/contracts`, P3.8.5) | Font picker | No: its files come with the server's rendering |
| `alignment`, `spacing` | Token from a scale | Segmented control | Yes |
| `image` | Media reference with alt text and focal point | Media picker | No |
| `video_url` | URL from allow-listed hosts | URL field | No |
| `link` | Typed link: resource reference or URL | Link picker | No |
| `product`, `collection`, `page`, `blog`, `menu` | Resource identifier | Resource picker | No |
| `product_list`, `collection_list` | Ordered identifiers | Multi-select picker | No |
| `html` | Markup rendered in a sandbox (§15) | Code field | No |
| `app_block` | `app_…/<handle>`: a block of an app that the store has (§15, P8-WP6) | List of the blocks of the store's apps | No |
| `css` | A stylesheet that passes the check of §15 (P5-WP5) | Code field | No |
| `date_time` | An instant in UTC (P5-WP6), for the countdown | Date and time in the store's time zone | No |

"Instant preview" settings are applied in the browser immediately: text, rich text and tokens of a section or block where the theme marked them, and global settings as CSS variables. All others are re-rendered by the server (§12.3). Settings may declare `visibleIf` conditions on sibling settings.

**Settings the platform reads (P5-WP5).** Some global settings mean the same in every theme, so the platform can use them outside the theme: `logo` (the checkout, account pages and emails), `favicon`, `socialImage` (what a shared link shows when the page has no image of its own), `colorAccent` and `colorAccentText` (first-party pages and emails) and `customCss` (§15). `@sb/theme-base/testing` checks that every first-party theme has them, of the right kind.

**Style presets and section presets (P5-WP5).** A style preset is a named set of global settings; choosing one replaces the colors, type and layout and keeps the logo, the links and the custom CSS (`withStylePreset`). It is one step of the editor's history. A section's presets are what the add-section catalog offers, grouped by the section's `category` (`banners`, `products`, `content`, `proof`, `contact`, `advanced`); their text is a key of the theme's catalog and is written in the merchant's language when the section is added.

**Labels and the admin's form (P3-WP6).** A setting's `label` and `info`, and an option's label, are keys of the theme's editor catalog (a dotted path such as `settings.colorAccent`), or text. A setting's `group` is named by `groups.<group>` in the same catalog, and a color scheme by `colorSchemes.<scheme>`; without one, the editor shows the key. The Admin API's `GET /themes/{id}/manifest` answers the manifest with the catalog in the merchant's language, and the admin builds one form for every type above from it (`apps/admin/src/themes/settings-form.tsx`), which the visual editor's inspector uses too (P5-WP3). A setting with a default that holds something else can be reset to it. `@sb/contracts` describes the setting types (`SettingDescriptor`), and a test of the SDK keeps every builder readable by it. Until P5-WP6 the form lets no `page` or `blog` be chosen. A `font` is chosen from the curated catalog by the family's name (P3.8.5).

**Contrast (P5-WP3).** A `color` names the colors beside it that it is read on in `contrastWith`. The form warns on both colors of a pair below 4.5 to 1 (WCAG AA), and `defineTheme` refuses a name that is no other color of the schema. A translucent color is not judged: what is behind it is not known. A warning never keeps a value from being saved.

Limits on values: `text`, `textarea`, `richtext` and `html` hold at most 500, 5,000, 20,000 and 50,000 characters unless the setting declares a lower maximum; lists hold at most 50 identifiers; link addresses are store paths or `http`, `https`, `mailto` and `tel` addresses of at most 2,048 characters; videos come from YouTube or Vimeo over HTTPS.

## 5. Template documents

```json
{
  "schemaVersion": 1,
  "sections": {
    "main": {
      "type": "product-main",
      "settings": { "galleryLayout": "thumbnails", "showVendor": true },
      "blocks": {
        "title":    { "type": "title" },
        "price":    { "type": "price" },
        "variants": { "type": "variant-picker", "settings": { "style": "pills" } },
        "buy":      { "type": "buy-buttons", "settings": { "showQuantity": true } },
        "details":  { "type": "description" }
      },
      "blockOrder": ["title", "price", "variants", "buy", "details"]
    },
    "related": {
      "type": "product-recommendations",
      "settings": { "heading": "You may also like", "count": 4 }
    }
  },
  "order": ["main", "related"]
}
```

Rules:

1. **Only overrides are stored.** A missing setting takes the schema default at render time, so new settings in a theme update apply automatically.
2. **Stable instance keys.** Sections and blocks are keyed by generated identifiers; order is a separate array, so reordering is a small, mergeable change.
3. **References are identifiers, not handles.** A dangling reference renders the section's empty state; it never fails the page.
4. **Unknown types are skipped** at render and flagged in the editor.
5. **Validation on every write** against the theme manifest: types, value ranges, allowed blocks, and the limits in NFR-SCAL-06. An invalid document cannot be saved as published (THM-014).
6. **Section groups** (`group.header`, `group.footer`) use the same document shape and are rendered around every template.
7. **Where sections may go.** A section lists the template types (`product`, …) and groups it may appear in; one that lists none may appear in every template but in no group. Alternate templates (`product.gift`) count as their type.
8. **Issues are addressable.** Validation returns every problem at once, each with a JSON Pointer path (RFC 6901) to the offending value and a stable code (`unknown_section`, `too_many_blocks`, `not_on_step`, …), so the editor can mark the exact field.
9. **Names are for the editor.** A section or block may carry a `name` of at most 60 characters, which the editor shows instead of the theme's name for its type (P5-WP2). The storefront never renders it, but the document is readable through the Storefront API, so it is no place for a secret.
10. **Alternate templates (THM-010, P5-WP6).** A template of a product, collection, page, blog or article can have alternates, `<type>.<name>`, at most 50 per theme. One begins as a copy, and belongs to its theme. The product or page names it in `template_suffix`; where the published theme has no template of that name, the usual one is shown, so changing themes breaks nothing. A draft page takes `?previewTemplate=<key>`, so that the editor can show an alternate nothing uses yet; live pages do not read it.
11. **Two kinds of migration.** Documents carry `schemaVersion`; an upgrade from an older format is applied before validation. A theme's major version may change its schemas: its `migrations` map stored instances from one major to the next, and the result is validated before it is stored (§13).
12. **Custom data in a setting (CAT-010, P6-WP8).** In a `product` or `collection` template, a setting of a section or block may store `{ "metafield": "<key>" }` instead of a value: it shows what the page's product or collection holds in that field, or its default. Text shows text, numbers, dates and addresses, in the words of the store's language; rich text shows rich or plain text; numbers, switches, colors, images, links and videos show the type of their own. Anywhere else, and for other kinds of setting, validation answers `source_not_allowed`. Only fields the merchant shows to shoppers can be read. A value the setting could not hold, such as a number out of its bounds, shows the default; longer text is shown whole. The editor offers the fields that fit beside each setting.

### 5.1 The look of one element

Since P5-WP11 ([ADR-031](../adr/0031-elements-have-a-look-of-their-own.md)) a section or a block may carry, beside its settings:

```json
{
  "type": "image-banner",
  "locked": true,
  "style": {
    "base": { "minHeight": "480px", "backgroundColor": "theme:colorAccent" },
    "mobile": { "minHeight": "320px" },
    "hover": { "opacity": 90 },
    "parts": { "@headings": { "mobile": { "fontSize": "28px" } } },
    "animation": { "name": "rise", "duration": 600, "delay": 0 },
    "transition": 200,
    "css": "& a { text-underline-offset: 4px }"
  }
}
```

- **Properties** are those of `STYLE_GROUPS` in `@sb/theme-sdk/document`: layout, spacing, typography, background, border, effects and media, with logical sides. Each has a kind and bounds; validation answers a JSON Pointer to what is wrong, as for settings.
- **States** apply in the order `base`, `tablet` (up to 1023 px), `mobile` (up to 767 px), `hover` (only where there is a pointer that can hover).
- **Parts** are `@headings`, `@text`, `@buttons`, `@images`, `@cards`, or the key of a setting that the theme marks as `editable`; at most 30.
- **`css`** is at most 5,000 characters, checked as the store's custom CSS is; `&` stands for the element.
- **`locked`** is for the editor. The API does not enforce it: it protects from mistakes, not from people.
- **Rendering** (`runtime/element-css.ts`): a `<style>` for each element that has a look, in the frame of its section, with selectors on `data-sb-style` and the block's attribute. They count for more than a theme's classes; the store's custom CSS can still be stronger. A page without styles has neither. Images of a background are resolved with the page's other images.
- **Animations** are CSS and run as the page loads. `Entrances`, which only pages with an animation load, holds back what is out of sight until it is scrolled to. Without scripts, or with `prefers-reduced-motion`, everything is simply there.

## 6. Rendering pipeline

1. **Resolve the store.** The storefront's request-interception layer (`proxy.ts` in Next.js 16) normalizes the host and looks it up in the cached host map. Unknown hosts get a platform 404. Non-primary hosts redirect to the primary domain. Every redirect starts with the address shoppers use (`STORES_SCHEME`, `STORES_PORT`), never with the scheme and port the server itself listens on, which are its own behind the edge.
2. **Apply store state.** Suspended and closed stores show an unavailable page with the correct status code. A store that asks for a password (TEN-007, P5-WP9) leads visitors without it to `/password`, the theme's own page without header and footer; the form there works without a script. Whoever gives the password holds the store's access key in a host-only cookie for 30 days. The key is an HMAC of the password's hash, so another password locks everybody out. The proxy compares it before any page, sends every page `private, no-store` and turns crawlers away in `robots.txt`. An order at its unguessable address and a preview with its token stay reachable.
3. **Resolve redirects** (CNT-004, P5-WP6). An address that shows nothing is looked up among the store's redirects before the 404 page: 308 to where it leads, with the query the shopper came with. The answers, also that there is none, are in the shared cache under the tag `redirects:<store>`.
4. **Pick the template.** Route → template key (see [UX §8](../product/04-ux-and-information-architecture.md#8-storefront-page-inventory)), using the resource's alternate template when one is assigned.
5. **Load configuration.** Published theme settings, the template and both section groups — cached and tagged.
6. **Run loaders in parallel**, each with a timeout. All data comes from the Storefront API through the tagged data client.
7. **Stream the page.** Layout (CSS variables from settings, fonts, `lang`, `dir`) → header group → sections → footer group. Each section sits in its own error boundary: a failing section renders nothing for shoppers, a visible placeholder in draft mode, and reports the error.
8. **Emit metadata.** Title, description, canonical URL, Open Graph and JSON-LD are produced by the platform from the page's data — themes do not own SEO correctness.
9. **Set cache headers** according to the route's cache class.

The sequence diagram is in [System architecture §8.1](01-system-architecture.md#81-storefront-page-view).

### 6.1 How the storefront app implements it (P3-WP4)

- **Host map.** It keeps answers for 30 seconds and unknown hosts for 10. Concurrent lookups of one host share one request to the API. When the API fails, a store already known is served for up to 5 minutes; an unknown one gets a 503 "unavailable" page, never a 404. Platform pages are complete documents answered by the proxy. A suspended store gets 503 and a closed one 410. A store without a theme ("opening soon") gets 503.
- **Route trees.** The proxy rewrites a live request to `/live/{storeId}/{path}` and a preview to `/draft/{storeId}/{token}/{path}`. The store and the token reach the pages in the path, because pages read no cookie or header; a test enforces this over everything the trees import (P3.4.7). Each tree has its own root layout, so `<html lang dir>` follows the store.
- **Theme registry.** Themes ship with the storefront build. The registry loads a theme's code (`import()`) the first time a store using it is rendered, and keys it by slug and major version; P3-WP8 may split it per section. Pages are rendered on every request until P3-WP9 adds the shared cache. Data reads are already conditional: the API answers `304` to an `If-None-Match` the in-process cache sends.
- **Global settings as CSS.** Each global setting becomes a custom property on `<html>` named `--sb-<kebab-case key>`, as in `colorAccent` → `--sb-color-accent`. Only values that cannot break out of a declaration are emitted:
  - hexadecimal colors;
  - finite numbers, with the setting's unit when it is a CSS unit;
  - the font's stack from the curated catalog;
  - token-shaped choices;
  - `1` or `0` for checkboxes.

  The layout also declares the faces of the fonts the global settings choose (P3.8.5, below).
- **Theme styles and text** (P3-WP5). The layout renders the theme's stylesheet outside every section's `Suspense` boundary, so it arrives with the first bytes and applies without JavaScript. The theme's text is formatted with `use-intl` in the store's locale and time zone, one translator per theme version, locale and zone. A message that is missing or fails is logged and shown as its key. The pseudo-locales `en-XA` and `ar-XB` pseudo-localize the default catalog.
- **Image and link settings** resolve before sections see them. The theme and template answers of the Storefront API list the library images their settings name ([API design §10.3](04-api-design.md)). A link to a product or collection becomes its handle's path when shoppers can see it, and `null` otherwise.
- **Menus** (P3-WP6). A `menu` setting holds a menu's identifier; the reference theme's header and footer read `main-menu` and `footer` by handle when none is chosen. The Storefront API resolves each item's link to an `href`, and leaves out an item it cannot show with its children (API design §10.3). Pages are rendered on every request until P3-WP9, so a saved menu or a published setting shows on the next request: P3-WP6's end-to-end test measured 1.3 to 2.0 seconds from the admin's confirmation, reloads included.
- **Collection and search pages** (P3-WP7). The route context gives loaders every value of each query parameter (`query`) beside the first (`searchParams`), on the routes that read the query. The reference theme's filter form is a GET form of the page, so filtering, sorting and paging work without JavaScript and every choice is in the address; facets are counted as API design §10.3 describes. While the engine is unavailable a collection shows its products without filters, in its own order, from the database, with a notice; search shows a notice.
- **Predictive search** (P3-WP7). The store's host answers `/search/suggest?q=&limit=` itself (`render/suggest.ts`): it asks the Storefront API and answers suggestions ready to show, with store paths, prices formatted in the store's locale, a thumbnail and a sentence a screen reader announces. It reads only the address, as every public route; a preview's answers carry its token in their links and are not kept, the live store's are `private, max-age=30`, and a `503` says search is unavailable. The reference theme's search field is a WAI-ARIA combobox over it.
- **Search engines and listing views** (P3.7.4). A collection whose address has a listing parameter (`LISTING_PARAMETERS`: sorted, filtered or past its first page) is a view of it: `noindex, follow`, and the collection's own address as its canonical URL, which an unfiltered collection gives too. Search pages are `noindex, follow`. Absolute addresses use `STORES_SCHEME` and `STORES_PORT` (`https` and none outside development and test). Other pages get their metadata with P3-WP8.
- **Search engines** (P3-WP8). The pages' metadata comes from the platform, never from the theme (`render/metadata.ts`, `render/structured-data.ts`):
  - **Titles and descriptions.** A page's title is `"{title} – {store}"`, and the home page's the store's name. The description is the resource's SEO description, else the first 160 characters of its text, cut at a word, else a sentence in the store's language. Store-level defaults (title, description, a social image) arrive with Online store → Preferences in P5; until then the store's name stands in.
  - **Canonical URLs and Open Graph.** Every indexed page names its own absolute address without query, and a listing view its collection's (P3.7.4). Open Graph and Twitter card tags give the title, the description, the address, the store's name and locale, and the widest version of the resource's first image up to 1,200 pixels. A product page is `og:type` `product`, with `product:price:amount` and `product:price:currency` for its lowest price.
  - **Robots.** Search pages and listing views are `noindex, follow`; draft pages `noindex, nofollow`.
  - **Structured data** (JSON-LD, escaped for a `<script>`): `Organization` and `WebSite` with a `SearchAction` on the home page; `Product` on a product page, with brand, category, images and one `Offer` per variant (its address names the variant when there are several), the price as a decimal from `@sb/core`'s `decimalAmount`, availability and condition; `BreadcrumbList` on product, collection, collections and policy pages. Search, 404 and the routes P5 adds have none.
  - **Crawler files.** The proxy rewrites `/robots.txt`, `/sitemap.xml` and `/sitemap/{pages|products-N|collections-N}.xml` to a third route tree, `app/seo/[store]/…`, always live, never a preview. `robots.txt` disallows `/search`, `/cart`, `/checkout`, `/account` and `/orders` and names the sitemap. The index lists the static pages, among them the policies that have text (P4-WP11), and one map per 5,000 products or collections (`SITEMAP_PAGE_SIZE`), each map ordered by identifier with `lastmod`; a map past the last answers 404. A suspended, closed or unready store never reaches them: the proxy answers its platform page (503 or 410). While the API fails they answer 503 with `Retry-After`. A store's password page has no flag yet; it arrives with its setting.
- **Images** (P3.8.4). The SDK's `Image` offers the WebP versions the image service makes (imgproxy cannot write AVIF), loads lazily unless it is the page's largest image above the fold, and fills its space with the image's color on average until it loads (`StorefrontImage.placeholder`, measured once by the worker, [architecture §12](01-system-architecture.md)). React announces a priority image with a preload; because every section streams in its own boundary, the preload reaches the document's head only when the section is ready before the head is sent, and otherwise arrives with the section.
- **Fonts** (P3.8.5). The curated catalog (`FONT_CATALOG` in `@sb/contracts`) has a sans-serif and a serif stack of the device's own fonts, which download nothing, and twelve families under the SIL Open Font License from Fontsource's variable packages: Inter, DM Sans, Manrope, Work Sans, Rubik, Vazirmatn, Lora, Playfair Display, Fraunces, Source Serif 4, Noto Naskh Arabic and Frank Ruhl Libre.
  - The storefront serves their WOFF2 files itself, from `/fonts/`, named after their content and cached for a year as immutable. `scripts/fonts.ts` copies them from the packages before `dev` and `build`, following `src/fonts/faces.json`, which it writes with `--manifest` and a test compares with the installed packages.
  - The layout declares an `@font-face` per face of each font the global settings choose, upright and italic along the weight axis, each subset with its Unicode range, so a browser downloads only the subsets of the characters it shows. It preloads the upright face of the store's script (from its locale; pseudo-locales count as Latin).
  - A font that does not draw the store's script is followed in the stack by the catalog's font for it in the same category: Vazirmatn or Noto Naskh Arabic for Arabic, Rubik or Frank Ruhl Libre for Hebrew. Then come the device's fonts.
  - Only the global settings' fonts are declared and loaded.
- **A page that does not exist** answers 404 with the theme's `404` template inside the store's layout, rendered on the server and readable without JavaScript (NFR-COMP-02; P3-WP10). Next.js 16 renders only an error shell on the server for a page-thrown `notFound()`, so the proxy decides before rendering (`livePage` in `stores/routing.ts`):
  - a path no route matches, or that does not decode, is rewritten to the live tree's `missing` route with status 404;
  - for a route that names a resource (a product, a collection, a page), the proxy asks the Storefront API whether shoppers can see it, through the shared cache that the page's own loaders read next, and rewrites a missing one the same way. Next.js keeps the status of a proxy rewrite. A lookup that fails or takes over 2 seconds lets the page render, which answers a missing resource with `notFound()` as before;
  - the runtime's own endpoints (`/search/suggest`, `/web-vitals`) are not pages and go through untouched.

  A draft preview resolves its pages as before; only the live tree is checked first.
- **The first flush** (P3-WP10). A page's sections start their loaders at once, and the first flush waits up to 250 ms (`FIRST_FLUSH_WAIT_MS` in `render/sections.tsx`) for their data. A section whose data is in by then is part of the first HTML: painted without waiting for a script, and readable without JavaScript. A later section streams in its own boundary, as before. React also sends a ready section apart once the page is over about 12 KB. Where scripts run, the sections after one that is missing stay invisible until it is in its place (`IN_ORDER`), so nothing a shopper sees is pushed down. React shows a streamed section with a script, so content that arrives after the first flush still needs JavaScript (NFR-COMP-02). With the shared cache warm, the reference theme's home and collections pages send every section in the first flush. On the product, collection and search pages one section each (the recommendations, the collection's products, the search results) still streams, in the same response a few milliseconds later, although its data is in: React's server components send parts of a large tree as separate chunks, and the HTML renderer waits for them at the section's `Suspense` boundary. The boundary stays, because only there does React contain an error thrown deep in a section on the server.
- **Core Web Vitals from shoppers** (P3.10.5). A live page loads a reporter (`render/web-vitals-reporter.tsx`, `useReportWebVitals` of `next/web-vitals`) in one page view out of `WEB_VITALS_SAMPLE_RATE` (default 0.1), decided once per view. It sends each measurement with `navigator.sendBeacon` to the store's own `/web-vitals`: the metric's name, value and rating and the page's path, nothing else and no identifier. The route validates the body (at most 1 KB, a known metric, a bounded value, a path), resolves the path's template, and records it in the histograms `sb.storefront.web_vitals.duration` (milliseconds) and `sb.storefront.web_vitals.layout_shift`, by store, metric, rating and template. It answers 204, or 400 and 413, always `private, no-store`. Previews send nothing.
- **Policies** (P4-WP11). `/policies/{type}` renders the `policy` template for `refund`, `privacy`, `terms` and `shipping` while the policy has text, and answers 404 otherwise. Its section reads it with `storefront.policies.get(type)` and titles it from the theme's catalog; `currentStore().policies` lists the written ones for links, which base theme 1.10.0 shows in the footer unless its menu has them. The checkout, the order page and the account pages link to them too, in a new tab, so that nothing typed is lost.
- **Not yet routed.** Alternate templates need a resource's `template_suffix`, which no work package has added yet. Blogs, articles and content pages answer 404 until P5 adds them; the password page for P3-WP9's store states, and redirects (step 3) for P5.

## 7. Data rules for themes

- Sections get data **only** through their loader and the SDK hooks. No direct network calls from theme code.
- Loaders are pure functions of settings and route context; they never read cookies or headers, which keeps public pages visitor-agnostic and cacheable.
- Every API call made through the data client is tagged automatically with the resources it returns. Its types are derived from the Storefront API's contracts, and `createStorefrontClient` (`@sb/theme-sdk/runtime`) makes it from the typed API client.
- Loaders have a time budget; on timeout the section renders its empty state and the page still ships.
- Prices and availability shown on public pages come from cached data and are refreshed by events. The authoritative check happens when adding to the cart and at checkout (CRT-003).

## 8. Caching and invalidation

| Tag | Attached to | Invalidated by |
| --- | --- | --- |
| `store:{id}` | Everything rendered for a store | Store settings or status change, `policy.updated` (every footer links to the policies) |
| `theme:{instanceId}` | Settings, templates and groups of the published instance | `theme.published` |
| `product:{id}` | The product page and any section showing the product | `product.updated`, `product.deleted`, `inventory.level_changed` |
| `collection:{id}` | The collection page and sections listing it | `collection.updated`, `collection.deleted` |
| `menu:{id}` | Header and footer | `menu.updated`, `menu.deleted` |
| `page:{id}`, `article:{id}` | Content pages | `page.updated`, `page.deleted`, and the equivalent article events added in P5 |

| Cache class | Routes | Policy |
| --- | --- | --- |
| **Public** | Home, product, collection, page, blog, policy, 404 | Cached at the CDN and in the shared data cache; tag invalidation; `stale-while-revalidate` |
| **Public, short-lived** | Search, filtered collection views | Short TTL only |
| **Private** | Cart, checkout, order status, account | `no-store` |
| **Draft** | Anything in preview | `no-store`, `noindex` |

An invalidation worker subscribes to domain events, revalidates the affected tags in the shared cache, and asks the CDN to purge them. All storefront instances share one cache backend, so an invalidation reaches every instance. The target is NFR-PERF-10: visible within five seconds.

### 8.1 How it is implemented (P3-WP9)

- **The shared data cache** (`apps/storefront/src/data/shared-cache.ts`, `valkey-backend.ts`) keeps Storefront API answers in Valkey, the same Valkey for every instance. An answer is kept with the tags the API named in `X-Cache-Tags` and the moment, by Valkey's clock (`TIME`), the instance looked it up before asking the API. The key layout and both sides' Lua scripts are in `@sb/contracts/shared-cache`, which the storefront and the worker share.
- **Validity.** One script reads an answer, its tags' latest invalidation and Valkey's clock in a single round trip. An answer is served without asking while it was looked up after every one of its tags was last invalidated and while it is fresh: what tags cover (`no-cache`) for five minutes, as a backstop; lists and filtered views (`max-age=30`) for 30 seconds. Past that it is asked again with `If-None-Match`, which usually costs a `304`. Since both sides read Valkey's clock, no two machines' clocks are compared, and a change that lands while the API is answering makes that answer stale at once. Answers live an hour in Valkey; an invalidation is remembered for two.
- **The invalidation worker** is the `storefront.invalidate_cache` subscriber in the API's worker. Each event of the table above becomes its tags: `store.updated` (new, for a change of a store's name, time zone or language) and `store.status_changed` become `store:{id}`; a product event, and `inventory.level_changed` through the variant's product, become `product:{id}`; collection, menu and `theme.published` events become their own tags, the replaced theme's included. Once the event's unit of work has committed, a `storefront-cache.invalidate` job marks the tags in Valkey and then asks the `CdnProvider` to purge. A price change was marked in Valkey within five seconds in the integration test, and was on the storefront page within five seconds end to end.
- **Stampedes.** An instance asks the API once for concurrent requests of the same answer. Across instances, one holds a three-second lock in Valkey while it asks. The others wait up to a second for its answer, or serve the answer it replaces when only the backstop ran out. While Valkey is unreachable an instance falls back to its own cache, which never serves what tags cover without asking.
- **Hit ratio.** `sb.storefront.cache.lookups` counts every lookup by `sb.store_id` and `sb.cache.result` (`hit`, `revalidated`, `stale`, `miss`, `bypass`). The hit ratio is `hit` over all lookups.
- **The CDN policy** (`apps/storefront/src/stores/cache-policy.ts`) is sent by the proxy with every live page, by the route's cache class. Public pages, the 404 page and the crawler files get `public, max-age=0, s-maxage=300, stale-while-revalidate=60`. Search, suggestions and sorted, filtered or paged collections get `public, max-age=0, s-maxage=30, stale-while-revalidate=30`. The cart gets `private, no-store`, and drafts keep theirs (§11). Next.js keeps a `Cache-Control` the proxy set on a dynamic page; the production build was checked. Public pages carry `Cache-Tag: store:{id}`. The CDN keys by host, path and query, so two stores never share an entry. Public routes set no cookie, which the public-routes test enforces.
- **What is not done the way the table reads.**
  - The CDN keeps a page under its store's tag only, because a page's other tags are known only while it streams, after its headers were sent. So every invalidation also purges the store's pages at the CDN.
  - There is no CDN yet (decisions D3 and D4): the first `CdnProvider` adapter purges nothing.
  - Rendered segments are not cached. A render reads its answers from the shared cache instead, and Next.js's segment cache would need Cache Components.
  - Pages are still rendered on every request at the origin.

## 9. Dynamic shopper state

Public HTML contains nothing specific to a visitor. Cart count, cart drawer contents and signed-in state are **client islands**: small components that fetch from same-origin routes on the store's domain after the page loads. Those routes are handled by the storefront server, which reads the shopper's first-party cookies and calls the Storefront API on their behalf. This keeps pages cacheable, keeps cookies first-party on custom domains, and means store domains never need cross-origin access to the API. Predictive search's `/search/suggest` (P3-WP7) is the first such route; it needs no cookie, since suggestions are the same for every visitor.

The cart (P4-WP2) has five endpoints on the store's host, `GET /cart/data` and `POST /cart/add`, `/cart/change`, `/cart/note` and `/cart/discount` (P4-WP5), in a route tree of their own (`app/shopper`), the only one that reads or sets a cookie:

- **The cookie** holds the cart's id and token. It is `HttpOnly`, `SameSite=Lax` and of the store's host only, and named `__Host-sb_cart` over HTTPS, so that a sibling store cannot plant one. It lasts as long as the cart. The token never appears in an answer to the browser.
- **Changes come from the store's own pages only** ([Security §6.3](07-security-and-compliance.md)).
- **Answers are ready to show**: prices formatted, problems, notices and refusals written in the store's language. They are `private, no-store`, and the client that reads carts has no cache.
- **A cart that expired or was bought** is forgotten; adding starts another.
- **Before the page's script runs** the product form posts itself, with the product and the option values picked (`product`, `option.0`, …, and the variant `shown`). `/cart/add` finds the variant and goes on to `/cart`; a combination that is sold out or does not exist leads back to the product. Once the script runs, it takes over what was picked.
- **Without JavaScript** the product form still adds and goes on to `/cart`, which says that the cart needs JavaScript: its page is the same for everyone.
- **In a preview** the cart is the live store's, and its links keep the preview's token.
- **A signed-in shopper's cart follows them** (P4-WP3). When a device has no cart, or its cart was taken over by another device, these endpoints claim the shopper's own through the session cookie.

## 10. First-party pages

Checkout (`/checkout`), order status (`/orders/{token}`) and customer account (`/account`) are part of the storefront app but **not** part of any theme ([ADR-018](../adr/0001-foundational-decisions.md)).

- They take branding from the published theme's global settings: colors, fonts, corners. The logo is the `logo` setting of a section of the header, by convention; a theme without one gets the store's name.
- They never render theme sections, custom CSS, custom HTML, or third-party scripts other than the payment provider's hosted fields.
- They ship with a strict content-security policy.

The account (P4-WP3, `apps/storefront/src/shopper/account.ts`) has `/account` (the shopper's orders, each leading to `/orders/{token}`), `/account/addresses`, `/account/profile` and `/account/sign-in`:

- **Plain HTML from a route handler** in the `app/shopper` tree, with no React and no script. Every form posts to the store and answers a redirect, so all of it works without JavaScript. Values are escaped by the template (`html.ts`).
- **The address form** has the fields of its country (`@sb/core/addresses`). Without a script, choosing another country is a small form of its own that loads the page again (P4-WP4).
- **The session's cookie** is `__Host-sb_customer` over HTTPS, with the attributes of the cart's. Without a session, or with one that ended, every page leads to signing in.
- **Where a store offers no accounts** (Settings → Customer accounts) `/account` is the theme's 404 page. The base theme's header links to the account only where there is one (`currentStore().customerAccounts`).
- **In a preview** the account is the live store's.

The checkout and the order page (P4-WP7, `apps/storefront/src/shopper/checkout.ts`) are plain HTML too, and share the account's parts (`page-parts.ts`):

- **One address, three steps.** `/checkout` shows the first step the cart is not through: contact and delivery, shipping method, payment. The finished ones are shown above it with a link to change them (`?step=`), and the summary with the discount code is always there, folded on a phone. Every form posts to the store and answers a redirect.
- **One small script** says what is wrong when a field is left, asks for the form of another country, and guards against sending twice. Everything works without it, and it is allowed by its hash.
- **Leaving to pay** goes through a page of the store that sends the shopper on: with `form-action 'self'`, browsers also refuse a form's redirect to another origin. **Coming back** is `/checkout/return`, which asks the API to complete the checkout; while there is no outcome it asks again by itself a few times.
- **The order** is at `/orders/{token}`, for whoever has the address: `no-store`, `noindex`, and without a referrer.

**Reviews** (P6-WP8, `apps/storefront/src/shopper/reviews.ts`) are written at `/orders/{token}/reviews`, a page of the same kind with a form for each product that arrived. The order's page and the email that asks lead there.

### 10.1 Forms, feeds and crawlers (P5-WP6)

- **The contact form and the newsletter** are posted to `/forms/contact` and `/forms/newsletter` on the store's host. They work without a script; with one, the page shows the outcome in place. The storefront takes them from the store's own pages alone and drops what fills in a field no person sees. The API limits and keeps them (security §9), and the worker emails a message to the merchant.
- **Feeds**: `/blogs/<blog>/feed.xml` is RSS 2.0 of the newest 20 articles, named in the blog's pages. Pages, blogs and articles are in the sitemap, and an article has `BlogPosting` structured data.
- **The home page's title and description** are the merchant's (Online store → Preferences, P5-WP9), or else the store's name and a sentence with it. The image of shared links is the theme's `socialImage`.

## 11. Draft mode and preview

- The editor asks the API for a **preview session**: a short-lived, signed token bound to one theme instance and one staff user. The Storefront API reads it from `X-Preview-Token` since P3-WP3; the editor gets one from `POST /themes/{id}/preview-session` since P5-WP1. It lasts an hour, and the editor replaces it after 50 minutes, which loads the preview again on the same page.
- The storefront accepts the token as a URL parameter. In draft mode it renders that instance instead of the published one, bypasses all caches, sends `noindex`, and allows framing only by the admin origin. Since P3-WP4 the parameter is `preview`. Draft pages are answered with these headers:
  - `Cache-Control: private, no-store`;
  - `X-Robots-Tag: noindex, nofollow`;
  - `Content-Security-Policy: frame-ancestors <admin origin>`;
  - `Referrer-Policy: no-referrer`, so the token never leaves in a `Referer`.

  A token the API refuses gets the "preview has expired" page. Live pages answer `frame-ancestors 'none'`.
- The token travels in the URL, not in a cookie, because the preview runs inside a cross-site frame where cookies are unreliable. The SDK's `Link` primitive carries the token across navigations automatically.
- **Shareable preview links** (THM-011, P5-WP4) use the same parameter with another token: 256 random bits, of which only the hash is stored, for one theme of one store. A link lasts between one and 30 days, a theme has at most 20 at a time, and a revoked link stops at the next page. It shows the theme as the editor does, unpublished changes included, and follows it when it is published. The address is shown once, when the link is made. The Storefront API looks such a token up in the store that the request is for, so a link never opens another store.

## 12. Visual editor

### 12.1 Parts

| Part | Where | Responsibility |
| --- | --- | --- |
| Editor shell | Admin | Layout, top bar, device switcher, publish controls |
| Document store | Admin | Normalized working copy of settings and templates, selection, dirty state, history |
| Structure tree | Admin | Sections and blocks; add, remove, duplicate, hide, reorder |
| Inspector | Admin | Schema-driven form for the selected element; the same form generator as the theme settings screen from P3. Beside it, its look and its animation (§5.1, P5-WP11) |
| Canvas | Admin, over the preview | A toolbar, handles for width, height and position, and the grip that moves the selected element (P5-WP11) |
| Section library | Admin | The theme's sections and presets by category with search, and the store's saved sections (P5-WP11) |
| Preview frame | Admin | Hosts the storefront in draft mode; owns the bridge |
| Bridge runtime | Storefront, draft mode only | Selection outlines, click-to-select, applying instant patches, refreshing |

### 12.2 Bridge protocol

Messages are exchanged with `postMessage`, carry a protocol version, and are accepted only from the expected origin and window on both sides. Version 1 is in `@sb/contracts/editor-bridge` (P5-WP1; `patch`, `set-theme-vars` and `section-error` since P5-WP3; the last nine since P5-WP11).

| Direction | Message | Purpose |
| --- | --- | --- |
| Preview → editor | `ready` | Handshake after each load: protocol version, current path and template |
| Editor → preview | `select` | Outline a section or block and scroll it into view |
| Preview → editor | `selected` | An element was clicked in the preview |
| Editor → preview | `patch` | Apply an instant-preview setting change in the browser |
| Editor → preview | `set-theme-vars` | Apply global style changes as CSS variables |
| Editor → preview | `refresh` | Re-render from the server after the draft was saved |
| Editor → preview | `navigate` | Show another page |
| Preview → editor | `navigated` | The preview moved to another page; the editor switches template context |
| Preview → editor | `section-error` | The sections of the page that failed to render, sent when they change |
| Editor → preview | `style` | Show the look of an element before it is saved |
| Editor → preview | `replay` | Play an element's animation again |
| Preview → editor | `geometry` | Where the selected element is, how wide 100% is for it, the direction of its text and the settings it marks |
| Preview → editor | `edit-asked` | A text was double-clicked; the editor decides whether it may be written in place |
| Editor → preview | `edit` | Let a text be written in place, with its stored value |
| Preview → editor | `edited` | What was written |
| Editor → preview | `drag-over`, `drag-end` | Where the pointer drags an element, and that it stopped |
| Preview → editor | `drop-place` | Where the element would go, which the preview also marks |
| Preview → editor | `key` | One of the editor's keys was pressed in the preview |

How version 1 behaves:

- **What an element is.** A section or block is named by its template or section group, its section and its block, since identifiers repeat between templates. In draft mode every section, and `<main>`, carries `data-sb-template`; live pages do not.
- **`ready` and `navigated`.** Every load sends `ready`. `navigated` is for a page that changed its address without loading. The path never carries the preview token.
- **Clicks.** The first click on an element selects it and does nothing else. On what is selected already, a click does what it does in the store, so links can be followed. Key presses always do.
- **Outlines** are drawn over the page, not on its elements, so no theme can hide or move them.
- **`refresh`** renders the page again in place (`router.refresh()`), which keeps scroll position and selection. What is selected before it is on the page, as a section just added is, scrolls into view once it appears.
- **`patch`** names a section or block, a setting, its new value (the default when nothing is stored) and whether it is text or formatted text. The preview writes it into the elements of that section or block marked with the setting, never as raw HTML: formatted text is built anew from the elements, attributes and links that stored rich text may hold (`@sb/contracts/rich-text`, which the API sanitizes with too). Of attributes, only marked `data-*` ones are written.
- **`set-theme-vars`** carries settings by key. The preview turns them into variables by its own theme's schema, with the checks that the server's rendering applies, in a stylesheet above the page's own.
- **No greeting.** A page that loads without a `ready` is not one of the preview: another site, the checkout and account pages, which refuse every frame, or an expired preview. The editor says so and offers the home page.
- **Editing on the page (P5-WP11).** The preview measures and marks; it never decides. The canvas is drawn by the admin over the frame, so a theme cannot cover it, and pointers that drag are captured there, so nothing is lost when they cross into the frame. What the preview answers is checked again: a place to drop is one the structure's operations allow, and a text is a setting that the theme's schema has.
- **Several elements.** `selected` says whether a key was held to add to the selection; `select` names the others, which get an outline of their own.
- **Writing in place** is for plain texts that the theme marks as `editable` and that show a value of their own; formatted text is edited in its field. Pasting keeps the words only. Escape goes back.
- **Not in a frame** the bridge does nothing. Live pages do not load it.

### 12.3 How a change becomes visible

1. The merchant changes a setting. The document store applies it as a patch and records the inverse patch for undo.
2. If the setting supports instant preview, the editor sends `patch` (or `set-theme-vars`) at once — the preview updates within the NFR-PERF-08 budget of 150 ms.
3. In parallel, changes are debounced and saved to the working copy through the API as a JSON Patch with the base version (`PATCH …/settings` and `PATCH …/templates/{key}`). `copy` is not supported: a short patch of copies could grow a document without limit.
4. If the change needs server rendering, the editor sends `refresh` after the save succeeds; the preview re-renders the affected content with the new draft and keeps scroll position and selection.
5. Structural changes (add, remove, reorder) always follow the save-then-refresh path.

How settings behave since P5-WP3:

- **Saving.** Typing and dragging are saved once they pause for 250 ms, a choice at once. Only the last value of a run is sent, and a run is one change in the history until it pauses for a second. A preview follows every save with a `refresh`, also for what it has shown already, so that it always ends as the server renders it.
- **No flicker.** The preview holds each value it was sent until a rendering that began after it is on the page. An older rendering that arrives meanwhile is corrected before the browser paints (`apps/storefront/src/editor/live-values.ts`).
- **Invalid values** stay in their field with the reason; they are neither saved nor shown in the preview. What only the API refuses is shown on the field it names, and the next change is saved with it.
- **Defaults.** Only what differs from the default is stored (§5), so setting the default again removes the override.
- **Measured** by `e2e/quality/editor.quality.ts` in CI, against the built admin and storefront, from the input event to the painted frame (NFR-PERF-08); the pause before saving counts.

Since P5-WP2 structural changes are saved at once, without a delay (`apps/admin/src/editor/saver.ts`): one request at a time for each template, each at the version the last answer gave, and changes made meanwhile go together in the next. A change is never split between requests, since only whole ones leave a valid document. What could not be saved stays in the editor with "Try again"; after a version conflict, or a refusal, the editor offers to load the saved version instead. Leaving with unsaved changes asks first.

### 12.4 Working copies, publishing and revisions

- Editing never touches what shoppers see. Opening the published theme in the editor edits its **working copy** — a draft theme instance linked to the published one, created on first edit.
- **Autosave** persists every change to the working copy. **Discard** deletes the working copy. A draft has none: it is edited itself, and goes back through its history. Versions go on from the deleted copy's, so an `ETag` never names another document than the one it was given for.
- **Publish** copies the working copy over the published instance in one database transaction, records a revision, emits `theme.published`, and removes the working copy. Publishing a different theme from the library swaps the `published` role in one transaction.
- Since P3-WP2 the Admin API does this: a working copy starts with its instance's settings, templates and their versions, so a client's `ETag` stays valid across its creation, and the instance's settings and templates are read and written through it from then on. Every publish takes a per-store advisory lock first, so publishes of a store happen one after another, then locks the published row and the instance it publishes; an edit locks what it writes for share, so a publish waits for the edits in flight, and an edit that finds its working copy published meanwhile answers `409`. Publishing a draft that has a working copy (a theme that was published and edited, then replaced) publishes the working copy's state.
- **What publishing changes** is asked of the API (`GET /themes/{id}/changes`, P5-WP4) and shown before it is confirmed: the settings, and for each template the sections added, removed, changed and put in another order. The same answer lists what keeps the theme from being published. Publishing checks all of it again.
- **Revisions** are snapshots of the settings and every template, taken at each publish. The first publish of the published instance also keeps the state before it, which nobody published, so that a store can go back to how it began. Restoring a revision loads it into the working copy, or into the draft itself, for review; it goes live only when published. The unpublished state it replaces is kept as an `autosave` revision, unless the newest revision already holds it, so restoring loses nothing and does not ask. A template that the revision does not know stays. Restoring what is published already leaves no working copy. **Named versions** (`manual`, THM-019, P5-WP11) are taken on demand, at most 100 for a theme, and are restored like the others.
- **Undo and redo** operate on the session's patch history (bounded to 100 changes) and flow through the same save and preview path. Since P5-WP4 they have buttons and the usual keys (Ctrl or ⌘ with Z, with Shift or Y to redo), except while a text field has focus, whose own typing the browser undoes. Inside the preview the page passes on the editor's keys since P5-WP11. Undoing a change of another page shows that page. Publishing keeps the history; discarding and restoring start it anew.

### 12.5 Concurrency and permissions

- Settings and each template carry a version. A save with a stale version is rejected with the current state; the editor applies its own unsaved changes on top of it where they do not meet, saves them and says so. Otherwise it shows the conflict and offers the saved version (P5-WP4). Changes meet where both touch the same setting, or something and what holds it; a list, such as the order of the sections, is one place. Changes made before the other's stay in the history only where they do not meet either.
- A presence indicator warns when another staff member has the same theme open. The editor says every 20 seconds that it is open (`POST /themes/{id}/presence`), and the answer names the others of the last 45. It is kept in Valkey only and is a hint: when Valkey is unreachable nobody is named, and versions still protect every change.
- Editing requires `themes:write`; publishing requires `themes:publish`.

### 12.6 Guardrails

- The "add section" catalog only offers what the schema allows at that position; limits are enforced in the UI and on the server. The operations are in `@sb/theme-sdk/document` beside the validator (`structure.ts`, P5-WP2), and a test applies random series of them to show that the validator accepts what they make and rejects what they refuse. Each preset of a section is one choice of the catalog; a section without presets is one choice, with its defaults. A choice at its limit stays in the menu with the reason.
- Dragging and the keys keep sections in their template or group. A block may move to another section that accepts its type (P5-WP11); cutting and pasting also reaches other pages.
- **The clipboard** is the browser's storage for the store, so that it reaches other pages and tabs. What is pasted is checked against the theme like anything else: settings the theme does not know, and blocks it does not accept, are refused with the reason.
- **Saved sections** (THM-018) are copies. Changing one page changes no other, and deleting a saved section leaves the pages as they are.
- **What is locked** cannot be changed, moved or removed, nor can anything in it, until it is unlocked (`packages/theme-sdk/src/document/structure.ts`).
- **Handles have keys:** arrows change a width, height or position by one step, with Shift by ten. Dragging is one change in the history.
- Color pairs below WCAG AA contrast show a warning in the picker (§4).
- A section that the preview cannot show is marked in the structure and in the inspector (P5-WP3).
- Publishing is blocked while any template is invalid; the editor lists the problems and links to them.
- Every editor operation has a keyboard path, moves focus to what it changed, and is announced (NFR-A11Y-02).
- Choosing a template opens a page that uses it: the page seen last, else the first visible product or collection, a written policy, or one the merchant picks (P5-WP2). Pages, blogs and articles wait for P5-WP6, which gives them something to show.

## 13. Theme versions and updates

| Change | Version bump | Rollout |
| --- | --- | --- |
| Bug fix, visual refinement, new optional setting, new section or block | Patch or minor | Automatic for every instance on deploy. `pnpm themes:diff` compares the manifests with those of `main` in CI and proves the change is additive |
| Removing or retyping a setting, removing a section or block, tightening a limit | Major | Opt-in. Both majors are bundled; an instance pins its major. A migration function converts settings and templates; the merchant receives the migrated theme as a draft to review and publish (THM-015, P8-WP4: `migrations` of the theme, `POST /themes/{id}/update`, **Update** in the theme library) |

First-party themes are compiled into the storefront build. A registry maps theme and major version to lazily loaded section modules, so a page loads only the code of the sections it uses.

## 14. Rules every theme must pass

Enforced in CI for every theme in the repository, and by the theme check for what partners submit (§17).

| Area | Rules |
| --- | --- |
| **Performance** | Images only through the SDK `Image` (dimensions, responsive sources, modern formats, lazy loading; the largest above-the-fold image prioritized). Server components by default; client components only for interaction. JavaScript budget per template (NFR-PERF-06): the reference theme's are measured in a browser by CI's storefront quality job (P3-WP10, testing strategy §5.7). Fonts only from the curated self-hosted catalog. No third-party scripts in theme code |
| **Accessibility** | Landmarks and heading order; visible focus; full keyboard operation; presets meet AA contrast; reduced-motion respected; alt text taken from media (NFR-A11Y-01) |
| **Localization** | No hard-coded text; logical CSS properties; no text baked into images; money, dates and numbers through SDK components (NFR-I18N-01, NFR-I18N-02) |
| **SEO** | One `h1` per page; semantic markup; no overriding of platform-generated metadata |
| **Resilience** | Every section renders an empty state when its data or references are missing |
| **Theme quality matrix (P5.8.3)** | Every first-party theme passes the same checks: `describeTheme` of `@sb/theme-base/testing` (package, text, contrast of every style preset in every color scheme, every section with and without data), axe on every template in both directions, the visual baselines, and the JavaScript budget per template |
| **Sticky parts** | The runtime wraps every section, so what should stay on the screen is made sticky on the wrapper (`:has(> .header[data-sticky])`), not inside it. A header stays only where the screen is at least 30em high, says its height in `--header-height` for anchors and sticky columns, and its open menu scrolls by itself |
| **Testing** | Each section has presets rendered in the theme playground for visual-regression, accessibility and right-to-left checks |

## 15. Custom code

| Capability | Limits |
| --- | --- |
| **Custom CSS** per theme instance (THM-012) | The global setting `customCss`, so that undo, publishing, revisions and preview treat it as any other. At most 50,000 characters. Refused, with the construct named, rather than changed in silence: `@import`, `</style`, `expression(`, `javascript:`, `behavior:`, `-moz-binding`, and `url()` other than `https:` and images in `data:` (`forbiddenCss` in `@sb/theme-sdk/document`, which reads through comments and escapes). Checked by the API when it is saved, by the form while it is written, and again before it is rendered. In a `<style>` of its own after the theme's; never on first-party pages |
| **Custom HTML block** (THM-012) | Rendered inside a sandboxed frame (`srcdoc`, `allow-scripts allow-forms allow-popups`, never `allow-same-origin`) with an opaque origin: no access to the page, cookies, storage or shopper data. Height adapts by message, up to a limit. `e2e/tests/custom-code.spec.ts` runs a script in it that tries each |
| **Tracking pixels** (SFR-012) | Only through the consent-aware tracking manager (P6-WP5, below), never through theme code or custom HTML |
| **App blocks, embeds and pixels** (API-008, P8-WP6) | Pages of an app in sandboxed frames without an origin, never a script in the page ([ADR-030](../adr/0030-apps-reach-a-storefront-through-frames.md); below) |
| **Arbitrary scripts in the page** | Not available, to merchants and apps alike |

**Measuring and consent (P6-WP4, P6-WP5; `src/tracking`).** Every live page but the password's holds `Visits`, a small client component; drafts, demos and the playground do not. It decides in the browser, from the choice kept in the cookie `sb_consent`, the time zone and Global Privacy Control, whether the visitor may be measured (`consent.ts`). If so it sends the view to `/visit` on the store's own host, which passes it to `POST /events` with the shopper's address and browser. The pixels (`pixels.ts`) are a file of their own, loaded only when they are needed, so they cost a page nothing otherwise (NFR-PERF-06). A theme's cart tells the page of an addition by the event `sb:cart-added` of `useCart`. Additions to the cart and the start of a checkout are told to the store's analytics by the server; without a visit that the browser began, they count for nothing. The purchase reaches pixels through `/pixels`, a page that the order's page frames (security §10). The question (`consent-dialog.tsx`) is in the HTML of every such page, hidden, and a few inline lines beside it (`ask-early.ts`, made of the same constants) show it with the first paint: shown by the page's scripts, it was the largest thing on a phone's screen to appear, at 3.1 s in Lighthouse against a budget of 2.5 s. An answer pressed before the scripts run is kept for them.

**What apps add (P8-WP6, [ADR-030](../adr/0030-apps-reach-a-storefront-through-frames.md)).** `GET /store` answers `appExtensions`: every block of the store's apps, and the embeds and pixels that somebody switched on under Settings → Apps. `render/app-extensions.ts` gives each address the store, the language, the kind of page and the resource it is about (`store_id`, `locale`, `page`, `resource_id`), and nothing about the shopper. Three things show them:

- **Blocks:** the section “App block” (`app-block`) and the block `app` of the product section, in every first-party theme, through the SDK's `AppBlock`. The frame loads when it comes near the screen, tells its height (`sb-app-height`) and hears the page's colors (`sb-app-look`). Partner themes offer blocks with `s.appBlock`.
- **Embeds:** `tracking/app-frames.ts` puts them in the corner at the end of the page once the visitor's choice allows their category. They start at 64 by 64 pixels and may ask for up to 400 by 640 (`sb-app-size`). They stay while the visitor moves between pages, and hear where they are (`sb-app-page`).
- **Pixels:** invisible frames that hear the events the merchant's own pixels get (`sb-app-event`), purchases included, through `/pixels`.

Installing or uninstalling an app, and switching an extension, tag the store's pages as changed. An app that its maker or the platform stops is gone from pages as their cached copies end, an hour at most.

**Product feeds (MKT-002).** `/feeds/google.xml` and `/feeds/meta.xml` on a store's host lead, for a moment, to the file the worker made last.

## 16. Local development

- `pnpm dev` serves seeded stores at `http://<handle>.stores.localhost:3000`, with hot reload for theme code.
- **Theme demos** (THM-001, P5.8.4): `/demo/<theme>/<locale>/<style>/<index | collection | product>` on the stores domain itself renders a page of a theme in one of its looks from the SDK's sample store, in every environment. The admin's theme catalog and the welcome page frame it; `frame-ancestors` names the admin alone, the page is `noindex`, and its content is `inert`, since its links lead nowhere.
- A **theme playground** route renders every section with each of its presets, in both text directions — the basis for visual-regression and accessibility tests. It is `/playground/<theme>/<locale>/<style>` on the stores domain itself (`http://stores.localhost:3000`), and `…/templates/<key>` renders a default template. It uses the storefront's renderer over the SDK's sample store; `?data=empty` renders sections without their data. A sample cart answers its pages' `/cart/data` (P4-WP2). It answers in development and test only, never on a store's host, with `noindex` and `no-store`. A right-to-left check uses the `ar-XB` pseudo-locale. Its visual baselines are taken in the Playwright container (`pnpm --filter @sb/e2e test:visual`).
- Template documents for the seeded stores live in `themes/<theme>/templates` and are installed by the seed script.

## 17. Partner themes (P8-WP4)

Partners submit their theme's source; it is checked, reviewed by a person, and built into the platform like a first-party theme ([ADR-028](../adr/0028-partner-themes-are-reviewed-and-built-in.md), which also holds the alternatives). A theme imports only the SDK and React.

| Step | Where |
| --- | --- |
| **Write** | `sb-theme` of `packages/theme-cli`: `init` copies the starter theme, `dev` renders it through Vite with sample data or a store's published data through the Storefront API, `manifest` writes `manifest.json`. Partners read `apps/web/content/developers/themes.md` |
| **Check** | `checkTheme` of `packages/theme-check`, the same code in the tool and in the API. It reads the source without running it: files and sizes, imports, globals, elements, styles, text, the manifest and templates, and the comparison with the version accepted last (§13) |
| **Submit** | `POST /admin/v1/stores/{storeId}/theme-submissions` from a development store of an organization with a partner profile. A theme's name belongs to the first organization that submits it. A new submission replaces one that waits |
| **Review** | The console's **Theme reviews** (`trust_safety`, `admin`): the source, changed files first, and the questions a check cannot answer. Accepted or returned, with a note the partner reads |
| **Build in** | `pnpm themes:import <file>` writes the package under `themes/`; the pull request passes the quality matrix of §14, and the next release ships the theme |

## 18. Headless storefronts (P8-WP6)

A merchant can build the whole storefront themselves (API-008). `packages/headless-starter` is the kit to start from: a small React and Vite application over `@sb/sdk/storefront` and a publishable key, from the product list to the order. `src/shop.ts` holds the cart and the checkout without any framework; the pages are there to be replaced. It depends on nothing of the platform but the SDK, and `storefront-extensions.int.test.ts` buys with it through the public API alone.

A payment at a provider leads back to the merchant's own site when the publishable key names its origin (`allowedOrigins`). Any other address is refused, so that a stolen key cannot send shoppers elsewhere after they paid. A headless storefront has no themes, apps' extensions or consent dialog of ours: `GET /store` says what the store has, and the merchant's site decides what it shows and asks.
