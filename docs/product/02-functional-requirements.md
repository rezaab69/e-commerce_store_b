# Functional Requirements

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Vision & scope](01-product-vision-and-scope.md) · [Non-functional requirements](03-non-functional-requirements.md) · [Implementation checklist](../delivery/02-implementation-checklist.md)

## How to read this document

- Each requirement has a stable ID (`AREA-NNN`), a priority, and the phase in which it is delivered.
- **Priority** is MoSCoW relative to general availability: **M** must have, **S** should have, **C** could have. Requirements in phase **P9** are outside v1; they are listed so the design leaves room for them.
- **Phase** refers to the [roadmap](../delivery/01-roadmap.md). Two phases (for example `P1, P7`) mean the foundation ships first and the complete capability later.
- **Traceability:** every requirement in P1–P8 is covered by at least one work package in the implementation checklist (its `Covers:` line); P9 requirements are covered by the P9 epics in the roadmap.
- Requirements state *what* the system does. *How* is in the architecture documents; *how well* is in the non-functional requirements.

There are 197 requirements in 25 areas:

| Prefix | Area | Prefix | Area |
| --- | --- | --- | --- |
| `IDN` | Identity & access | `ORD` | Orders |
| `TEN` | Organizations, stores & settings | `FUL` | Shipping & fulfillment |
| `CAT` | Catalog | `TAX` | Taxes |
| `INV` | Inventory | `DSC` | Discounts |
| `MED` | Media | `CUS` | Customers |
| `SFR` | Storefront | `NTF` | Notifications |
| `THM` | Themes & visual builder | `MKT` | Marketing |
| `CNT` | Content | `ANL` | Analytics |
| `DOM` | Domains | `BIL` | Plans & billing |
| `CRT` | Cart | `PLT` | Platform administration |
| `CHK` | Checkout | `API` | APIs & extensibility |
| `PAY` | Payments | `I18N` | Internationalization |
| | | `DAT` | Data management |

---

## 1. Identity & access

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| IDN-001 | A merchant can sign up with email and password. The email address must be verified before the store can be launched. | M | P1 |
| IDN-002 | Users sign in and out with server-side sessions. A user can list their active sessions and revoke any of them. | M | P1 |
| IDN-003 | A password can be reset through a single-use, time-limited emailed link. Resetting revokes all existing sessions. | M | P1 |
| IDN-004 | Owners and admins invite staff by email, assign a role per store, resend or revoke invitations, and remove members. | M | P1 |
| IDN-005 | Access is role-based: system roles (Owner, Admin) plus staff presets built from a granular permission catalog. Every admin action is permission-checked on the server. | M | P1 |
| IDN-006 | Authentication endpoints resist abuse: rate limits, progressive delays, a bot challenge, and responses that do not reveal whether an account exists. | M | P1 |
| IDN-007 | Security-relevant and data-changing admin actions are recorded in an append-only audit log: actor, action, target, time, IP address and a summary of the change. | M | P1 |
| IDN-008 | Merchants can browse, filter and export their store's audit log. | S | P7 |
| IDN-009 | Multi-factor authentication with authenticator apps and recovery codes. An organization can require it for all members. Sensitive actions require re-authentication. | M | P7 |
| IDN-010 | Merchants can sign in with an external identity provider (OpenID Connect, for example Google). | C | P7 |
| IDN-011 | Passkeys (WebAuthn) as a sign-in and second-factor method. | C | P8 |
| IDN-012 | Custom roles composed from the permission catalog. | C | P8 |
| IDN-013 | Shoppers can optionally sign in to a per-store account with a one-time email code. Shopper accounts are isolated per store. | M | P4 |

## 2. Organizations, stores & settings

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| TEN-001 | Signing up creates an organization owned by the new user. A user can belong to several organizations and switch between them. | M | P1 |
| TEN-002 | An owner or admin creates a store by giving a name, a unique handle, country, currency, time zone and default language. The store is provisioned with working defaults (location, menus, theme, settings) and is immediately usable. | M | P1 |
| TEN-003 | An organization can own several stores, within its plan limit. The admin offers a store switcher. | S | P1 |
| TEN-004 | Store data is strictly isolated: no user, API client or background job acting for one store can read or change another store's data. | M | P1 |
| TEN-005 | General store settings: name, contact email, legal business details, address, time zone, unit system, default weight unit, order-number format. | M | P1 |
| TEN-006 | A store has a lifecycle state — trial, active, past due, suspended, closed — that determines what the admin and the storefront allow. | M | P1, P7 |
| TEN-007 | Before launch, the storefront can be protected by a password and shows a "coming soon" page to visitors who do not have it. | M | P5 |
| TEN-008 | The admin home shows a setup guide (add a product, customize the theme, set up payments and shipping, connect a domain, launch) driven by automatic readiness checks. | S | P5 |
| TEN-009 | An owner can close a store: a data export is offered, the storefront goes offline, data is retained for a defined period and then deleted, and connected domains are released. | M | P7 |

## 3. Catalog

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| CAT-001 | Create, edit, archive and delete products with title, rich-text description, handle, status (draft, active, archived), vendor, product type, tags, and search-engine title and description. | M | P2 |
| CAT-002 | A product has up to three options whose values generate variants (per-product limit configurable, 100 by default). Each variant has SKU, barcode, price, compare-at price, cost, weight, taxable and requires-shipping flags, and an optional image. | M | P2 |
| CAT-003 | Products have ordered media (images; video by URL) with alt text. Any image can be assigned to a variant. | M | P2 |
| CAT-004 | Manual collections: hand-picked products in a merchant-defined or attribute-based sort order, with title, description, image and SEO fields. | M | P2 |
| CAT-005 | Automated collections: membership defined by conditions on tag, type, vendor, title, price and stock, combined with "all" or "any". Membership updates automatically. | S | P2 |
| CAT-006 | In the admin, products can be searched (title, SKU), filtered (status, vendor, type, tag, collection, stock) and sorted, with pagination. | M | P2 |
| CAT-007 | Bulk actions on selected products: change status, add or remove tags, delete. | S | P2 |
| CAT-008 | Products, with variants and image URLs, can be imported from and exported to CSV asynchronously, with a dry run, progress, and a row-level error report. Re-importing the same file does not create duplicates. | M | P2 |
| CAT-009 | A product can be duplicated, including its variants and media. | S | P2 |
| CAT-010 | Merchants can define typed custom fields (metafields) on products, variants, collections, customers and orders, and use them in themes. | S | P6 |
| CAT-011 | Shoppers who bought a product can leave a rating and review. Merchants moderate reviews. Ratings appear on the storefront and in structured data. | S | P6 |
| CAT-012 | A product can be scheduled to be published at a future date and time. | C | P6 |
| CAT-013 | Digital products (downloads), product bundles and subscription products. | C | P9 |

## 4. Inventory

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| INV-001 | Inventory can be tracked per variant. The system maintains on-hand, committed and reserved quantities and derives the available quantity shown to shoppers. | M | P2 |
| INV-002 | Per variant, the merchant chooses what happens at zero stock: stop selling, or continue selling (backorder). | M | P2 |
| INV-003 | Stock is changed by adjustments with a reason. Every change is recorded in a history showing who, when, why and by how much. | M | P2 |
| INV-004 | Stock is reserved when a shopper starts paying, committed when the order is placed, released if payment fails or expires, and optionally restocked on cancellation or refund. Stock set to "stop selling" is never oversold by concurrent checkouts. | M | P4 |
| INV-005 | Merchants are alerted when a variant falls below its low-stock threshold. | S | P6 |
| INV-006 | Inventory quantities can be exported and updated by CSV. | S | P2 |
| INV-007 | Inventory at multiple locations, with stock transfers and location-aware fulfillment. | C | P9 |

## 5. Media

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| MED-001 | Images are uploaded directly from the browser to storage, with validation of type, size and dimensions. Unsafe files, including scripted SVG, are rejected or sanitized. | M | P2 |
| MED-002 | Images are delivered in responsive sizes and modern formats from a CDN. A focal point can be set so that crops keep the subject in view. | M | P2 |
| MED-003 | Each store has a media library to browse, search, reuse, describe (alt text) and delete files. Deleting a file that is in use requires confirmation. | M | P2 |
| MED-004 | Media storage is limited per plan, and usage is shown to the merchant. | S | P7 |
| MED-005 | Hosted video with transcoding and adaptive streaming. | C | P9 |

## 6. Storefront

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| SFR-001 | Every store is served over HTTPS at `<handle>.<STORES_DOMAIN>` from the moment it is created. | M | P3 |
| SFR-002 | The storefront provides these page types: home, product, collection, collection list, search, cart, content page, blog and article, policy pages, 404, and password page. | M | P3 |
| SFR-003 | The product page shows the gallery, price (with compare-at price), variant selection that updates price, availability, image and URL, quantity, add to cart, description and recommended products. | M | P3 |
| SFR-004 | Collection pages offer sorting, pagination and faceted filtering (availability, price range, option values, vendor, type, tag). The filter state is part of the URL. | M | P3 |
| SFR-005 | Shoppers can search the catalog with typo tolerance. A predictive search shows suggestions while typing. | M | P3 |
| SFR-006 | First-party themes are responsive from 320 px upward and meet WCAG 2.2 AA. | M | P3 |
| SFR-007 | Storefront pages meet the performance targets NFR-PERF-01 and NFR-PERF-02 on the reference theme. | M | P3 |
| SFR-008 | Search-engine fundamentals: server-rendered pages, canonical URLs, editable titles and descriptions, Open Graph tags, structured data (product, breadcrumb, organization, article), XML sitemap, robots.txt. | M | P3 |
| SFR-009 | Signed-in shoppers have an account area: order history and status, saved addresses, profile. | M | P4 |
| SFR-010 | A store's default language can be any supported language, including right-to-left ones. Theme text, layout direction, and money, date and number formats follow it. | M | P3 |
| SFR-011 | Where the visitor's region requires it, a consent banner lets visitors accept or refuse non-essential cookies and tracking by category. The choice is recorded and honored. | M | P6 |
| SFR-012 | Merchants connect analytics and advertising pixels (for example GA4, Meta, Google Tag Manager) without code. Pixels fire only with consent. | S | P6 |
| SFR-013 | A store can publish in several languages, with translated content, locale-specific URLs and hreflang tags. | C | P9 |
| SFR-014 | A store can show and charge prices in several currencies. | C | P9 |
| SFR-015 | Wishlists and recently viewed products. | C | P9 |

## 7. Themes & visual builder

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| THM-001 | The platform offers a theme catalog: one first-party theme at Alpha, at least three at GA. A store installs themes from the catalog. | M | P3, P5 |
| THM-002 | Pages are composed from templates: an ordered list of sections, each with ordered blocks, all configured through typed settings defined by the theme. | M | P3 |
| THM-003 | Header and footer are section groups shared by every page. | M | P3 |
| THM-004 | Global theme settings control colors, typography, layout, buttons, logo, favicon and social links. Style presets apply a complete look in one step. | M | P3, P5 |
| THM-005 | In the visual editor, merchants add, remove, duplicate, hide and reorder sections and blocks, by drag-and-drop or keyboard. | M | P5 |
| THM-006 | Editing a setting updates a live preview of the real storefront. The preview switches between desktop, tablet and mobile widths, and clicking an element in the preview selects it in the editor. | M | P5 |
| THM-007 | Editing is safe: undo and redo, automatic saving of drafts, explicit publish, and discard of unpublished changes. Nothing reaches shoppers until it is published. | M | P5 |
| THM-008 | Each publish is kept as a revision. A merchant can view the history and restore an earlier revision. | S | P5 |
| THM-009 | A store keeps a library of theme instances. Any instance can be duplicated, renamed, edited as a draft, published or deleted. | M | P5 |
| THM-010 | Merchants can create alternate templates (for example a second product layout) and assign them to specific products, collections or pages. | S | P5 |
| THM-011 | An unpublished theme can be shared through an expiring preview link. | S | P5 |
| THM-012 | Advanced users can add custom CSS to a theme instance, and embed custom HTML in an isolated block that cannot access the page, cookies or shopper data. | S | P5 |
| THM-013 | The editor offers a library of ready-made section presets ("patterns") to insert. | S | P5 |
| THM-014 | Templates and settings are validated against the theme's schema. Unknown sections, invalid values and exceeded limits are rejected and cannot be published. | M | P3 |
| THM-015 | When a theme receives a new version, a store can update while keeping its customizations. | S | P8 |
| THM-016 | Partners can build themes with a theme SDK and CLI and submit them for review. | C | P8 |
| THM-017 | An assistant generates a starting design and content from a short description of the business. | C | P9 |
| THM-018 | Merchants can save sections under a name and insert copies of them into any page. | S | P5 |
| THM-019 | Merchants can keep the state of a theme as a named version, without publishing, and restore it. | S | P5 |
| THM-020 | Any section or block, and its headings, texts, buttons, images and cards, can be given a look of its own: dimensions, position, spacing, typography, background, border, shadow and effects, for all screens, for tablets, for phones and under the pointer. | S | P5 |
| THM-021 | Merchants can edit on the preview itself: write texts in place, change width, height and position by dragging, and move sections and blocks. Every such change also has a way by keyboard. | S | P5 |
| THM-022 | Several sections or blocks can be selected, and copied, pasted, duplicated, hidden, locked, moved or removed together. A locked element cannot be changed until it is unlocked. | S | P5 |
| THM-023 | Sections and blocks can come in with an animation as the page loads or is scrolled to them, and change smoothly under the pointer. Nothing moves for visitors who ask for less motion. | C | P5 |

## 8. Content

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| CNT-001 | Navigation menus with up to three levels, linking to products, collections, pages, blogs, policies or any URL. | M | P3 |
| CNT-002 | Content pages with rich text, SEO fields, visibility, and a choice of template. | M | P5 |
| CNT-003 | Blogs with articles: author, tags, featured image, excerpt, publication date; RSS feed. | S | P5 |
| CNT-004 | URL redirects: created automatically when a handle changes, and managed manually, including CSV import. | M | P5 |
| CNT-005 | Policy pages (refund, privacy, terms of service, shipping) with starter templates, linked from the footer and the checkout. | M | P4 |
| CNT-006 | A contact form that emails the merchant, and a newsletter sign-up that records consent. Both are protected against spam. | S | P5 |

## 9. Domains

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| DOM-001 | Each store receives a free subdomain on `<STORES_DOMAIN>` derived from its handle. | M | P1 |
| DOM-002 | A merchant connects a custom domain by following DNS instructions. The platform verifies it, then issues and renews its TLS certificate automatically. | M | P5 |
| DOM-003 | One domain is primary. All other domains of the store redirect to it permanently, and HTTPS is enforced. | M | P5 |
| DOM-004 | A domain is activated only after proof of ownership. A hostname can belong to one store at a time and is released when it is removed or the store closes. | M | P5 |
| DOM-005 | Merchants can buy a domain through the platform. | C | P9 |

## 10. Cart

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| CRT-001 | Shoppers add, update and remove items in a cart without signing in. The cart persists across visits on the same device for 30 days (configurable). | M | P4 |
| CRT-002 | All prices, discounts, shipping, taxes and totals are calculated by the server. Values sent by the browser are never trusted. | M | P4 |
| CRT-003 | Stock and purchasability are validated when adding to the cart and again at checkout. The shopper is told clearly when a price or availability has changed. | M | P4 |
| CRT-004 | When a shopper signs in, the device's cart is merged with their saved cart. | S | P4 |
| CRT-005 | Line items can carry custom properties (for example engraving text) and the cart can carry a note. Both appear on the order. | S | P4 |

## 11. Checkout

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| CHK-001 | Shoppers can check out as guests. Creating an account is optional. | M | P4 |
| CHK-002 | Checkout is a single flow — contact, delivery address, shipping method, payment, confirmation — with an always-visible order summary. | M | P4 |
| CHK-003 | Address forms adapt to the selected country: fields, labels, required fields, region lists, postal-code validation. | M | P4 |
| CHK-004 | A discount code can be entered and removed during checkout, with a clear message when it does not apply. | M | P4 |
| CHK-005 | The totals shown at checkout (subtotal, discounts, shipping, taxes, total) are exactly the totals recorded on the order. | M | P4 |
| CHK-006 | A successful payment creates exactly one order, even if the shopper retries, the browser closes, or the provider notifies more than once. | M | P4 |
| CHK-007 | After payment the shopper sees an order status page, reachable later from the confirmation email, showing fulfillment progress and tracking. | M | P4 |
| CHK-008 | Checkout runs on the store's own domain and carries the store's logo, colors and fonts. | M | P4 |
| CHK-009 | Express wallets offered by the payment provider (for example Apple Pay, Google Pay) are available where supported. The reference provider offers none (ADR-021); the port has the capability for the first one that does. | S | P6 |
| CHK-010 | Checkouts abandoned after the email was entered are listed in the admin, and recovery emails with a link that restores the cart are sent automatically. | S | P6 |
| CHK-011 | Merchants configure checkout fields (phone, company: hidden, optional or required), order notes, the marketing opt-in, and a terms acknowledgement. | M | P4 |
| CHK-012 | Post-purchase offers, tips and gift options. | C | P9 |

## 12. Payments

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| PAY-001 | Payments run through a provider-independent interface. Merchants connect their own provider accounts. The platform never holds shopper funds. | M | P4 |
| PAY-002 | A reference card provider is supported, with card details entered only on pages or in fields of the provider or the bank, and with strong customer authentication. The reference is Zarinpal, on the bank's page (ADR-021). Card data never reaches platform systems. | M | P4 |
| PAY-003 | Manual payment methods — cash on delivery and bank transfer — with merchant-defined instructions. Such orders stay pending until marked as paid. | M | P4 |
| PAY-004 | Full and partial refunds, by line item and/or amount, executed with the payment provider and reflected on the order. | M | P4 |
| PAY-005 | Payment status is reconciled from provider notifications, tolerating duplicates, delays and out-of-order delivery. | M | P4 |
| PAY-006 | Each store has a test mode that uses provider sandboxes. Test orders are clearly marked. | M | P4 |
| PAY-007 | Provider credentials are stored encrypted and are never shown again in full or written to logs. | M | P4 |
| PAY-008 | Further payment providers can be added as adapters, each verified by a shared conformance test suite. A second provider ships by private beta. | S | P6 |
| PAY-009 | Merchants can choose to authorize at checkout and capture later. | S | P6 |
| PAY-010 | Provider risk signals and disputes (chargebacks) are visible on the order. | C | P8 |
| PAY-011 | Integrated platform payments and plan-based transaction fees. | C | P9 |

## 13. Orders

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| ORD-001 | The admin lists orders with search (number, customer, email) and filters (payment status, fulfillment status, date, tag). | M | P4 |
| ORD-002 | The order page shows items, prices, discounts, taxes, totals, customer, addresses, payments, fulfillments, and a timeline of every event and staff comment. | M | P4 |
| ORD-003 | Orders can be cancelled, with choices to restock and refund, and archived. | M | P4 |
| ORD-004 | Each store numbers its orders sequentially, with a configurable prefix and suffix. | M | P4 |
| ORD-005 | Staff can add internal notes and tags to orders. | S | P4 |
| ORD-006 | Invoices and packing slips can be generated as PDF in the store's language. | S | P6 |
| ORD-007 | Orders can be exported to CSV with the current filters. | S | P6 |
| ORD-008 | Staff can create draft orders (for example phone orders) with custom items and prices, and send the customer a payment link. | S | P6 |
| ORD-009 | Order editing after placement, and returns management. | C | P9 |

## 14. Shipping & fulfillment

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| FUL-001 | Merchants define shipping zones (countries and regions) with rates: flat, by order value, by weight, and free above a threshold. | M | P4 |
| FUL-002 | Orders are fulfilled in full or in part with carrier, tracking number and tracking link. The shopper is notified. | M | P4 |
| FUL-003 | Carts containing only items that do not require shipping skip the shipping-method step. | M | P4 |
| FUL-004 | Local pickup and local delivery as delivery methods. | S | P6 |
| FUL-005 | Live carrier rates, shipping-label purchase, and shipping profiles per product group. | C | P9 |

## 15. Taxes

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| TAX-001 | A store chooses whether its prices include tax. Calculations and displays follow that choice. | M | P4 |
| TAX-002 | Merchants define tax rates by country and region, whether shipping is taxed, and which products are exempt. | M | P4 |
| TAX-003 | Taxes are recorded on each order per line and per rate, and shown at checkout, on the order and on invoices. | M | P4 |
| TAX-004 | Automated tax calculation through tax providers, cross-border VAT schemes, VAT-number validation, and tax-exempt customers. | C | P9 |

## 16. Discounts

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| DSC-001 | Discount codes for a percentage, a fixed amount or free shipping, applying to the whole order or to chosen products or collections. | M | P4 |
| DSC-002 | Conditions on discounts: minimum order value or quantity, start and end date, total usage limit and per-customer limit. Limits hold under simultaneous use. | M | P4 |
| DSC-003 | Automatic discounts that apply without a code. | S | P6 |
| DSC-004 | "Buy X, get Y" discounts. | C | P6 |
| DSC-005 | Rules for combining discounts, and discounts limited to customer segments or named customers. | S | P6 |
| DSC-006 | A report of discount usage and the revenue associated with each discount. | S | P6 |
| DSC-007 | Generation of batches of unique single-use codes. | C | P8 |
| DSC-008 | Gift cards. | C | P9 |

## 17. Customers

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| CUS-001 | A customer record is created or matched by email at checkout, for guests and account holders alike. | M | P4 |
| CUS-002 | The admin lists customers with search, and shows each customer's contact details, addresses, orders and total spent. Staff can create and edit customers. | M | P4 |
| CUS-003 | Marketing consent is recorded with time and source. Customers can withdraw it at any time. | M | P4 |
| CUS-004 | Staff can add notes and tags to customers and save segments defined by filters (spend, order count, last order date, location, tags, consent). | S | P6 |
| CUS-005 | Customers can be imported from and exported to CSV, preserving consent. | S | P6 |
| CUS-006 | On request, a customer's personal data can be exported or erased. Erasure anonymizes order history where records must be kept. | M | P7 |
| CUS-007 | Business customers: companies, negotiated price lists and payment terms. | C | P9 |

## 18. Notifications

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| NTF-001 | Transactional emails are sent for: order confirmation, shipping confirmation and update, order cancellation, refund, customer sign-in code, and new order (to staff). They carry the store's branding and language. | M | P4 |
| NTF-002 | Merchants can edit each email's subject and content per language, preview it, send a test, and restore the default. | S | P6 |
| NTF-003 | Merchants can send email from their own domain after verifying it. Delivery, bounces and complaints are tracked. | S | P7 |
| NTF-004 | Staff choose which notifications they receive (new order, low stock). | S | P6 |
| NTF-005 | SMS, messaging-app and push notifications. | C | P9 |

## 19. Marketing

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| MKT-001 | The source of each order (referrer and campaign parameters) is recorded and reported. | S | P6 |
| MKT-002 | Product feeds for shopping and social catalogs (for example Google Merchant Center, Meta) are generated and kept up to date. | S | P6 |
| MKT-003 | Newsletter subscribers are listed, can unsubscribe through a link in every marketing email, and can be exported. | S | P6 |
| MKT-004 | Built-in email campaigns and automations. | C | P9 |

## 20. Analytics

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| ANL-001 | A dashboard shows sales, orders, average order value, sessions, conversion rate and top products for a chosen period, compared with the previous period, in the store's time zone. | M | P6 |
| ANL-002 | Reports on sales by product, collection, discount, country and channel, on new versus returning customers, and on inventory; all exportable to CSV. | S | P6 |
| ANL-003 | First-party, consent-aware measurement of the purchase funnel: product view, add to cart, checkout started, purchase. | S | P6 |
| ANL-004 | A live view of current visitors and orders. | C | P9 |

## 21. Plans & billing

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| BIL-001 | Plans and their entitlements (limits and features) are managed by platform staff without a software release. Entitlements are enforced consistently across the product. | M | P1, P7 |
| BIL-002 | New stores start with a free trial that needs no payment method. Before it ends the merchant chooses a plan. | M | P7 |
| BIL-003 | Merchants subscribe monthly or annually, upgrade or downgrade with proration, cancel at period end, and reactivate. | M | P7 |
| BIL-004 | Merchants can see and download invoices and receipts and maintain billing details and tax ID. Subscription invoices handle tax correctly. | M | P7 |
| BIL-005 | Failed subscription payments are retried, with notifications and a grace period, after which the store is suspended. Paying restores it. | M | P7 |
| BIL-006 | Merchants are warned before reaching a plan limit and offered an upgrade at the point of need. Exceeding a limit never loses data. | M | P7 |
| BIL-007 | Usage-based charges, subscription coupons and partner discounts. | C | P9 |

## 22. Platform administration

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| PLT-001 | Platform staff can search and inspect organizations, stores and users, including status, plan, domains and usage. | M | P7 |
| PLT-002 | Platform staff can view a store's admin as the merchant sees it (impersonation): time-limited, with a stated reason, read-only by default, clearly marked, and fully audited. | M | P7 |
| PLT-003 | Platform staff can suspend, reinstate and close stores, and work a queue of abuse reports through to takedown. | M | P7 |
| PLT-004 | Platform staff can override entitlements, extend trials and grant credits, each with a recorded reason. | M | P7 |
| PLT-005 | Features can be switched on for specific stores or a percentage of stores without a release. | M | P1 |
| PLT-006 | Platform staff manage the theme catalog: publish, update and retire theme versions. | S | P7 |
| PLT-007 | Platform staff see business metrics: sign-ups, activation, active stores, merchandise value, recurring revenue, churn. | S | P7 |
| PLT-008 | A public status page reports platform health. Announcements can be shown to merchants in the admin. | S | P7 |
| PLT-009 | Platform staff review and manage app and theme submissions. | C | P8 |

## 23. APIs & extensibility

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| API-001 | A versioned Admin API, documented with OpenAPI, covers everything the admin can do. The admin itself uses only this API. | M | P1 |
| API-002 | A Storefront API provides catalog reading, cart, checkout and customer-account operations, and is sufficient to build a complete custom storefront. | M | P3 |
| API-003 | API usage is rate-limited per client and store, with standard headers that tell clients their remaining allowance. | M | P1 |
| API-004 | Merchants create API tokens limited to chosen permissions. Tokens can be rotated and revoked. | S | P8 |
| API-005 | Merchants and apps subscribe to event notifications (webhooks) that are signed, retried on failure, logged and replayable. | S | P8 |
| API-006 | Third-party apps connect to stores through OAuth with explicit permission scopes. Merchants can install and remove apps. | S | P8 |
| API-007 | A developer portal offers API reference, guides, a changelog and official SDKs. | S | P8 |
| API-008 | Apps can add blocks and scripts to themes under the store's consent rules. A starter kit supports headless storefronts. | C | P8 |
| API-009 | A marketplace lists reviewed apps and themes for merchants to install. | C | P8 |

## 24. Internationalization

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| I18N-001 | All admin text is externalized for translation, and the admin layout works in right-to-left languages. | M | P1 |
| I18N-002 | Money, dates, numbers and addresses are formatted for the store's locale and time zone everywhere they appear. | M | P3 |
| I18N-003 | Additional languages for the admin, themes and emails can be added as language packs. The launch market's languages ship at GA. | S | P7 |
| I18N-004 | Dates can be shown in non-Gregorian calendars where the locale calls for it. | C | P9 |

## 25. Data management

| ID | Requirement | Pri | Phase |
| --- | --- | --- | --- |
| DAT-001 | Guided import of products and customers from the exports of other platforms, with column mapping and a dry run. | S | P6 |
| DAT-002 | A merchant can export all store data (products, customers, orders, content) at any time. | M | P7 |
| DAT-003 | Privacy operations: consent records, retention schedules applied automatically, and acceptance tracking for terms and data-processing agreements. | M | P7 |
| DAT-004 | Platform staff can restore a single store's data to an earlier point in time. | C | P9 |

---

## Changing requirements

- New requirements take the next free number in their area. Numbers are never reused.
- A dropped requirement stays in the table with priority **W** and a one-line reason.
- Re-phasing a requirement updates this table, the roadmap, and the `Covers:` line of the affected work packages in one change.
