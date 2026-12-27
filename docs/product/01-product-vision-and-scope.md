# Product Vision & Scope

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Functional requirements](02-functional-requirements.md) · [Roadmap](../delivery/01-roadmap.md)

## 1. Summary

StoreBuilder is a multi-tenant software-as-a-service platform that lets a merchant with no engineering skills launch and run a professional online store: choose a theme, customize it visually, add products, connect payments and shipping, attach a domain, and sell. The platform operator runs every store on one shared, secure and scalable system, and earns subscription revenue per store.

## 2. The problem

### For merchants

- Building a store that looks professional, loads fast and takes payments safely still requires either engineering skills or an agency.
- Easy tools produce generic or slow stores; flexible tools demand technical work and ongoing maintenance (hosting, updates, security).
- Local needs — language, right-to-left layout, local payment methods, local carriers, local tax rules — are often an afterthought.
- Leaving a platform is hard when data cannot be exported cleanly.

### For the platform business

- Thousands of stores must run on shared infrastructure without one store being able to see, slow down or break another.
- Money and orders must be handled with no tolerance for loss or duplication.
- The platform must stay fast and cheap to operate as the number of stores grows.

## 3. Vision and positioning

**Vision.** Any business can open a store that looks custom-built, loads instantly and sells reliably — without hiring an engineer.

**Positioning.** For small and growing merchants who want a professional online store without technical work, StoreBuilder is a hosted store builder that combines a guided visual editor with a complete commerce back office. Unlike generic site builders, it is commerce-first (catalog, checkout, orders and payments are the core, not an add-on); unlike self-hosted engines, there is nothing to install, patch or scale.

**Differentiation hypotheses** — to be validated with real merchants, not assumed:

| # | Hypothesis | How we test it |
| --- | --- | --- |
| H1 | A section-based builder with strong guardrails gets a non-technical merchant to a good-looking, fast store sooner than a free-form editor. | Usability tests at the end of P5; time-to-published-store metric |
| H2 | Localization built into the core (any language, right-to-left, pluggable local payments and shipping) wins markets that global platforms serve poorly. | Launch-market decision; adapter adoption in beta |
| H3 | Guaranteed storefront performance is a selling point merchants understand. | Core Web Vitals pass rate shown in the admin; beta interviews |
| H4 | "Every feature is an API" attracts agencies and developers who bring merchants with them. | Partner interest during P8 |
| H5 | A clean, complete data export lowers the perceived risk of signing up. | Sign-up survey; churn interviews |

## 4. Actors and personas

| Actor | Who they are | What they need most | Main surface |
| --- | --- | --- | --- |
| **First-time merchant** | Solo founder, little technical or design experience | To be selling quickly, with confidence that the store looks right and payments work | Admin, visual editor |
| **Growing brand** | Small team (owner, marketer, fulfiller) with steady orders | Roles and permissions, efficient order handling, discounts, analytics, reliability under load | Admin |
| **Agency / freelancer** | Builds and maintains stores for several clients | Multiple stores under one login, deep theme control, staff invitations, later APIs and a theme SDK | Admin, editor, APIs |
| **Shopper** | Anyone buying from a store, mostly on mobile | Fast pages, trustworthy checkout, clear order status | Storefront, checkout, emails |
| **Platform staff** | Support, finance, trust & safety, engineering | Visibility into stores, safe support tools, abuse handling, operational health | Platform console |
| **Developer / partner** (P8+) | Builds apps, themes, integrations, headless storefronts | Stable versioned APIs, webhooks, documentation, test stores | APIs, developer portal |

## 5. Jobs to be done

1. *Launch:* "Get my products online and take my first payment this week."
2. *Look right:* "Make the store match my brand without knowing how to code."
3. *Sell:* "Let customers find products, trust the checkout, and pay the way they are used to."
4. *Run:* "See new orders, ship them, refund when needed, and keep stock correct."
5. *Grow:* "Run promotions, win back abandoned carts, and understand what is selling."
6. *Delegate:* "Let my staff do their jobs without giving them access to everything."
7. *Trust:* "Know that my store is up, fast, secure, and that my data is mine."
8. *Operate (platform):* "Run every store safely on shared infrastructure, bill correctly, and act quickly on abuse."

## 6. Product principles

1. **First sale fast.** Every decision in onboarding is judged by time to a published store and a first order.
2. **Fast storefronts by default.** Themes ship with enforced performance budgets; merchants cannot accidentally build a slow store.
3. **Never lose an order or a cent.** Money and order operations are exact, idempotent and auditable.
4. **Isolation is absolute and invisible.** No store can affect another's data, performance or reputation.
5. **API-first.** The admin and the storefront use the same APIs offered to third parties. If the UI can do it, the API can.
6. **Localized from the core.** Language, text direction, currency, formats, addresses and tax are data, not code branches.
7. **Accessible to everyone.** Admin, checkout and first-party themes meet WCAG 2.2 AA.
8. **Guardrails over freedom in the builder.** The editor makes good results easy and broken results hard.
9. **The merchant owns their data.** Everything can be exported; nothing is held hostage.
10. **Boring where it matters.** Proven technology for money, identity and data; innovation in the builder and the experience.

## 7. Capability map and release scope

Releases map to roadmap milestones: **Alpha** (M1, end of P4), **Private beta** (M2, end of P6), **GA** (M3, end of P7), **Later** (P8–P9).

| Area | Alpha | Private beta adds | GA adds | Later |
| --- | --- | --- | --- | --- |
| **Accounts & stores** | Sign-up, organizations, stores, staff roles, audit trail | Setup guide, launch flow | MFA, plans and billing, store closure, audit log viewer | Passkeys, custom roles |
| **Catalog** | Products, variants, media, collections, inventory, CSV import/export | Metafields, reviews, scheduled publishing, low-stock alerts | Storage quotas | Digital products, bundles, multi-location inventory |
| **Storefront** | Reference theme, search, filtering, SEO foundations | Visual builder, three themes, pages, blog, redirects, custom domains | Language packs, accessibility audit | Multi-language and multi-currency storefronts, theme marketplace |
| **Selling** | Cart, checkout, card payments (reference provider) and manual methods, shipping zones, manual tax rates, discount codes | Second payment provider, automatic discounts, abandoned-checkout recovery, draft orders, local pickup | — | Automated tax, carrier rates, B2B, POS, platform payments |
| **Orders** | Orders, fulfillment, refunds, transactional emails | Invoices and packing slips, exports, editable email templates | Custom sender domains | Returns, order editing |
| **Growth** | — | Analytics dashboard and reports, tracking pixels, cookie consent, product feeds, customer segments | Help center, onboarding emails | Email campaigns, AI assistance |
| **Platform** | Tenant isolation, events, CLI operations | — | Platform console, impersonation, trust & safety, SLOs and on-call | Public API program, webhooks, apps, cell architecture |

## 8. Non-goals for v1

Stated explicitly so they are not built by accident. Each can be revisited after GA.

- **A free-form, pixel-level canvas editor.** The builder is section-based (see [ADR-006](../adr/0001-foundational-decisions.md)).
- **A multi-vendor marketplace** where many sellers share one storefront.
- **Processing payments ourselves.** Merchants connect their own payment provider accounts; the platform never holds shopper funds.
- **Point of sale and native mobile apps.**
- **ERP, accounting or warehouse management.** These are integrations, not features.
- **A third-party app and theme marketplace** (planned for P8).
- **Multi-language and multi-currency storefronts** (planned for P9). In v1 each store sells in one currency and one language of the merchant's choice, including right-to-left languages.
- **Subscriptions, digital downloads, bundles and gift cards** (planned for P9).

## 9. Business model

**Primary revenue:** a subscription per store, monthly or annual, after a free trial.

**Plans** are data, not code. The baseline assumes four placeholder tiers — *Starter, Growth, Pro, Enterprise* — sold in Iranian rials at placeholder prices (4,900,000, 12,900,000 and 39,000,000 a month; a year costs ten months; Enterprise is hidden and has no price) until the owner sets the real ones, which is a new version of a plan and not a release (`pnpm platform plans`). What the system fixes is the entitlement vocabulary each plan is built from:

| Entitlement key | Type | Meaning |
| --- | --- | --- |
| `stores.max` | limit | Stores per organization: the highest among the plans of its open stores |
| `staff.max` | limit | Staff accounts per store |
| `products.max` | limit | Products per store (fair-use ceiling) |
| `storage.max_bytes` | limit | Media storage per store |
| `themes.max_instances` | limit | Theme instances kept in the library |
| `domains.custom` | feature | Connect custom domains |
| `discounts.automatic` | feature | Automatic and advanced discounts |
| `checkout.abandoned_recovery` | feature | Abandoned-checkout emails |
| `analytics.reports` | feature | Detailed reports and exports |
| `api.access` | feature | API tokens and webhooks |
| `branding.remove_badge` | feature | Remove "Powered by" from the storefront |
| `transaction_fee_bps` | number | Platform fee on orders, in basis points (0 by default) |
| `support.level` | enum | Support tier |

**Secondary revenue, later:** transaction fees or integrated payments, marketplace revenue share, domain resale, usage-based add-ons.

## 10. Success metrics

Targets are starting hypotheses to recalibrate with beta data.

| Metric | Definition | Initial target |
| --- | --- | --- |
| **Active selling stores** (north star) | Stores with at least one paid order in the last 30 days | Tracked weekly; growth target set at GA |
| Gross merchandise value | Value of paid orders across all stores | Tracked |
| Activation | Share of new stores that publish within 7 days of sign-up | ≥ 30% |
| First sale | Share of published stores with a paid order within 30 days | ≥ 15% |
| Time to first product | Median time from sign-up to first saved product | ≤ 10 min |
| Time to published store | Median time from sign-up to launch, in usability tests | ≤ 30 min |
| Storefront quality | Share of stores passing Core Web Vitals (p75 field data) | ≥ 90% |
| Checkout completion | Orders ÷ checkouts started | ≥ 50% |
| Reliability | Storefront and checkout availability | ≥ 99.95% monthly |
| Support load | Tickets per active store per month | ≤ 0.3 |
| Business health | Trial-to-paid conversion, MRR, logo churn, net revenue retention | Set with the pricing decision |

## 11. Assumptions and open decisions

The baseline makes each decision below with a default so work is never blocked. None of them changes the architecture — they change adapters, content and configuration — but each has a point after which changing it becomes rework.

| # | Decision | Default assumed | What changes if different | Needed by |
| --- | --- | --- | --- | --- |
| D1 | **Launch market(s) and languages** | **Decided for the start 2026-12-25: Iran first.** Payments, currency display and address formats serve Iranian stores; stores of other countries work, and visitors from regions that ask for consent get the banner. The admin ships in English; stores may use any supported language, including right-to-left. **Languages decided 2026-12-26: English and Persian**; the Persian text is written with the product and should be read by a native speaker before M3 | Payment, shipping and SMS adapters; tax rules; legal documents; language packs; possibly hosting region | Before P4; ideally P0 |
| D2 | **Launch payment gateway(s)** | **Decided 2026-12-22 ([ADR-021](../adr/0021-zarinpal-reference-gateway.md)):** Zarinpal, whose shoppers pay on their bank's page, plus cash on delivery and bank transfer. **Second gateway decided 2026-12-25 ([ADR-024](../adr/0024-zibal-second-gateway.md)):** Zibal | Which adapter is built in P4 and P6. The payment port and checkout flow are unchanged | P4 start |
| D3 | **Hosting and data residency** | **Decided for staging 2026-12-24 ([ADR-023](../adr/0023-staging-on-one-linux-server.md)):** one Linux server from any provider, run from the repository with Docker Compose and Caddy; no hosted service. Production is decided before M2; the baseline is AWS with Cloudflare at the edge | Infrastructure code and managed-service choices only | P0-WP8 |
| D4 | **Brand name and domains** | Working title "StoreBuilder". **Decided for staging 2026-12-24:** two separate registered domains, one for the admin and the API, one for stores; their names are not chosen yet | Naming, package scope, DNS setup | P0-WP8; hard deadline P5-WP7 |
| D5 | **Pricing and plans** | **Decided for the start 2026-12-26:** four tiers with placeholder prices in rials, a year for ten months, no transaction fee; entitlement keys as in §9. The final prices are the owner's, set as data before M3 | Plan catalog data and marketing site | P7 start |
| D6 | **Commercial model** | **Decided 2026-12-26:** the platform keeps subscriptions and invoices itself, and each period's invoice is paid on the bank's page through the platform's own Zarinpal merchant; no card is stored and nothing is charged by itself. Merchants are merchant of record for sales; platform is merchant of record for subscriptions only; no transaction fee | Legal terms; whether platform payments (P9) moves earlier | P7 start |
| D7 | **Source control and CI** | GitHub with GitHub Actions | CI configuration only | P0-WP6 |
| D8 | **Email (and later SMS) provider** | Provider-agnostic port; chosen when production email is first needed | **Decided 2026-12-23: any SMTP relay, no vendor ([ADR-022](../adr/0022-email-over-any-smtp-relay.md))** | P4-WP10 |
| D9 | **Team and cadence** | Reference team of 4–5 engineers for estimates; work executed one work package at a time | Calendar estimates only | Informational |

## 12. Reference products

Used as a source of proven patterns, not as a specification to copy.

| Reference | What we take from it |
| --- | --- |
| Hosted commerce platforms (Shopify, BigCommerce) | The section/block theme model, the separation of financial and fulfillment status on orders, per-store subdomains on a separate domain, the admin information architecture merchants already know |
| Site builders (Wix, Squarespace) | Onboarding speed, style presets, the expectation that design changes preview instantly |
| Open-source engines (Medusa, Saleor, WooCommerce) | Domain models for carts, price lists and provider plug-ins; what self-hosting costs merchants |
| Payment platforms (Stripe) | API ergonomics: prefixed identifiers, idempotency keys, signed webhooks, test mode |
