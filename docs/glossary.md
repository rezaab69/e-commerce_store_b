# Glossary

> Baseline v1.0 · 2026-11-15

Terms are used with exactly these meanings across all documents, code, APIs and UI copy.

## People and accounts

| Term | Meaning |
| --- | --- |
| **Platform operator** | The company running StoreBuilder, and its internal staff (support, finance, trust & safety, engineering). |
| **Merchant** | A business that uses the platform to sell. Represented by an organization. |
| **Organization** | The merchant's account: the owner of one or more stores and the billing customer. |
| **User** | A person with a global login (email) who works in the admin. A user can belong to several organizations. |
| **Staff** | A user who is a member of a store with a role that grants permissions. The **Owner** is the member with ultimate authority over an organization. |
| **Shopper** | A person browsing or buying from a storefront. Becomes a **customer** record in that store when they check out or create an account. Customer records are per store and never shared between stores. |
| **Partner / developer** | A third party who builds apps, themes or custom storefronts on the platform's APIs (from Phase 8). |

## Platform and tenancy

| Term | Meaning |
| --- | --- |
| **Store** | One online shop. The store is the **tenant**: the unit of data isolation, configuration and subscription. |
| **Tenant isolation** | The guarantee that no request, job or query can read or change another store's data. Enforced by application scoping and by PostgreSQL row-level security. |
| **RLS** | Row-level security: PostgreSQL policies that filter every row by the current store. |
| **Control plane** | Platform-wide data and services: users, organizations, store registry, domains, plans, subscriptions, theme catalog. |
| **Data plane** | Per-store commerce data: catalog, customers, carts, orders, content, theme instances. Every table carries `store_id`. |
| **Cell** | A future scaling unit: a complete copy of the data plane serving a subset of stores. The control plane routes each store to its cell. |
| **Plan** | A subscription tier offered to merchants. |
| **Entitlement** | A feature, limit or value granted by a plan (for example `domains.custom`, `staff.max`), possibly overridden for one store. Permanent, unlike a feature flag. |
| **Feature flag** | A temporary switch for unfinished work, turned on for some stores, a share of stores or platform staff without a release (`pnpm flags`), and removed once the feature is released. Disabled, it is a kill switch. |
| **Handle** | A URL-safe identifier. A store's handle is globally unique and forms its subdomain. Product, collection, page and blog handles are unique within a store. |
| `PLATFORM_DOMAIN` | Placeholder for the platform's own domain: hosts the marketing site, `admin.` and `api.`. |
| `STORES_DOMAIN` | Placeholder for the separate registrable domain under which every store gets `<handle>.<STORES_DOMAIN>`. Kept separate from `PLATFORM_DOMAIN` so merchant-controlled content can never touch platform cookies. |
| **Custom domain** | A merchant-owned hostname (for example `www.brand.com`) connected to a store. |

## Commerce

| Term | Meaning |
| --- | --- |
| **Product** | A sellable item with a title, description, media, and one or more variants. |
| **Option** | A dimension along which a product varies (Size, Color). Up to three per product. |
| **Variant** | One purchasable combination of option values, with its own SKU, price and inventory. A product without options has exactly one default variant. |
| **Custom data** | Fields a merchant adds to products, variants, collections, customers or orders. The API calls a field a *metafield definition* and what a record holds in it a *metafield*. |
| **Review** | What a buyer wrote about a product, with one to five stars. Shoppers see it once it is **published**. |
| **Collection** | A group of products. **Manual** collections are hand-picked; **automated** collections are defined by rules. |
| **Inventory level** | Stock of a variant at a location: `on_hand`, `committed` (allocated to placed orders), `reserved` (held by in-progress payments). `available = on_hand − committed − reserved`. |
| **Location** | A place where inventory is held and fulfilled from. One default location in v1. |
| **Cart** | The single mutable pre-order record: lines, contact, addresses, shipping choice, discount codes. |
| **Checkout** | The phase of a cart's life between "contact details entered" and "payment completed". Not a separate record. |
| **Payment session** | One attempt to pay for a cart with a specific provider and amount. |
| **Order** | The immutable commercial record created when a cart is completed. Holds snapshots of lines, prices, taxes, discounts and addresses. |
| **Transaction** | A movement of money on an order: authorization, capture, sale, refund or void. |
| **Fulfillment** | A shipment (or hand-over) of some or all order lines, with tracking. |
| **Refund** | A return of money to the shopper, by line and/or amount, optionally restocking items. |
| **Discount** | A price reduction applied by code or automatically. |
| **Minor units** | The integer representation of money: cents for USD, whole units for zero-decimal currencies. All amounts are stored and transmitted this way. |
| **Merchant of record (MoR)** | The legal seller in a transaction. Merchants are MoR for their sales; the platform is MoR only for its own subscriptions. |
| **Test mode** | A store-level payment mode using provider sandboxes. Test orders are flagged and excluded from analytics. |

## Storefront and builder

| Term | Meaning |
| --- | --- |
| **Storefront** | The shopper-facing website of a store, rendered by `apps/storefront`. |
| **Theme** | A versioned package of code: section components, their schemas, global settings, presets and translations. |
| **Theme manifest** | The machine-readable description of a theme version (schemas, presets, limits) extracted at build time and used by the API and the editor. |
| **Theme instance** | A store's copy of a theme's configuration: global settings plus templates. A store can hold several instances; exactly one is **published**. |
| **Template** | A JSON document describing one page type (home, product, collection…): an ordered list of sections with their settings and blocks. |
| **Section** | A full-width, self-contained building block of a page (hero, featured collection, product details). Defined in code with a schema; configured in a template. |
| **Block** | A repeatable child element inside a section (a slide, a column, a product detail row). |
| **Setting** | A typed, schema-defined configuration value of a theme, section or block (text, color, image, product reference…). |
| **Section group** | A set of sections shared by all templates: header group and footer group. |
| **Preset** | A predefined configuration: a **style preset** for global settings, or a **section preset** offered in the "add section" catalog. |
| **Visual editor / builder** | The admin tool for editing a theme instance with a live preview. Section-based, not free-form. |
| **Draft mode** | Storefront rendering of an unpublished theme instance, reachable only with a signed preview token. |

## Architecture and engineering

| Term | Meaning |
| --- | --- |
| **Admin API** | The REST API used by the admin and by third-party apps to manage a store. |
| **Storefront API** | The REST API used by storefronts (ours and headless ones) to read the catalog and operate carts, checkout and customer accounts. |
| **Platform API** | The internal REST API behind the platform console. |
| **Platform console** | The internal back-office app for platform staff. |
| **Module** | A bounded part of the backend (catalog, orders…) with its own tables and a public interface. Modules talk through public interfaces and domain events only. |
| **Port / adapter** | A port is an interface the core defines for an external capability (payments, email, search). An adapter implements it for one provider. |
| **Domain event** | An immutable fact published by a module (`order.placed`). |
| **Outbox** | The table where domain events are written in the same database transaction as the change that caused them, then relayed to queues. Guarantees no lost or phantom events. |
| **Idempotency key** | A client-supplied key that makes a repeated request return the original result instead of acting twice. |
| **TypeID** | The public identifier format: a type prefix plus a base32-encoded UUIDv7, for example `prod_01jcz7m3k8e4rt5v6w7x8y9zab`. |
| **Contract** | A Zod-defined description of an API route or event, kept in `packages/contracts`, from which validation, types and OpenAPI are derived. |
| **ADR** | Architecture decision record. |
| **WP** | Work package: the unit of planned implementation work. |
| **DoD** | Definition of Done. |
| **SLO** | Service level objective. |
| **SAQ A** | The lightest PCI DSS self-assessment, applicable because card data is entered only into provider-hosted fields and never reaches platform systems. |
| **Core Web Vitals (CWV)** | LCP, INP and CLS: the user-experience metrics used as storefront performance targets. |
