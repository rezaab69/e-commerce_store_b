# UX & Information Architecture

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Functional requirements](02-functional-requirements.md) · [Storefront & theme engine](../architecture/05-storefront-and-theme-engine.md)

This document fixes the structure of the user experience: which surfaces exist, how the admin is organized, which screens each phase delivers, the interaction patterns every screen shares, and the journeys the product is judged by. Visual design (final colors, typography, illustration) is produced during implementation inside these rules.

## 1. Experience principles

1. **One obvious next step.** Every screen has a single primary action; empty states say what to do first.
2. **Fast feels trustworthy.** Optimistic updates where safe, skeletons instead of spinners, no blocking on background work.
3. **Safe by default.** Destructive actions are confirmed; unsaved changes are never lost silently; drafts are the default for anything shoppers can see.
4. **Consistent patterns.** A merchant who has learned one list page and one edit page has learned them all.
5. **Plain language.** Commerce terms a first-time merchant understands; no internal jargon; errors say what happened and what to do.
6. **Works everywhere.** Keyboard-complete, screen-reader friendly, usable on a tablet, correct in right-to-left.

## 2. Surfaces

| Surface | Users | Device priority | Application |
| --- | --- | --- | --- |
| **Admin** | Merchants and staff | Desktop first; tablet complete; phone for orders and products | `apps/admin` at `admin.<PLATFORM_DOMAIN>` |
| **Visual editor** | Merchants, designers | Desktop and large tablet | Full-screen mode of `apps/admin` |
| **Storefront** | Shoppers | Mobile first | `apps/storefront` on store domains |
| **Checkout & order status** | Shoppers | Mobile first | First-party pages in `apps/storefront` (not theme-controlled) |
| **Transactional email** | Shoppers, staff | Mobile mail clients first | `packages/email` templates |
| **Platform console** | Platform staff | Desktop | `apps/platform-admin` on a separate origin; in English |
| **The platform's site** | Prospects, and merchants who look for help | Mobile first | `apps/web` at `<PLATFORM_DOMAIN>` |

## 3. Admin information architecture

The left navigation is permission- and entitlement-aware: a staff member sees only what their role allows. The phase in which each entry first appears is shown in brackets.

```text
Home                                  [P1]  setup guide [P5], key metrics [P6]
Orders                                [P4]
  ├─ All orders                       [P4]
  ├─ Drafts                           [P6]
  └─ Abandoned checkouts              [P6]
Products                              [P2]
  ├─ All products                     [P2]
  ├─ Collections                      [P2]
  ├─ Inventory                        [P2]
  └─ Reviews                          [P6]
Customers                             [P4]
  ├─ All customers                    [P4]
  ├─ Segments                         [P6]
  └─ Subscribers                      [P6]
Discounts                             [P4]
Content
  ├─ Pages                            [P5]
  ├─ Blog                             [P5]
  ├─ Menus                            [P3]
  ├─ Media library                    [P2]
  └─ Redirects                        [P5]
Online store
  ├─ Themes → Customize (editor)      [P3 settings form, P5 visual editor]
  ├─ Domains                          [P5]
  └─ Preferences                      [P5]  SEO defaults, password protection
Analytics
  ├─ Dashboard                        [P6]
  └─ Reports                          [P6]
Apps                                  [P8]
─────────────
Settings
  ├─ General                          [P1]
  ├─ Staff & permissions              [P1]
  ├─ Locations                        [P2]
  ├─ Payments                         [P4]
  ├─ Checkout                         [P4]
  ├─ Invoices                         [P6]
  ├─ Customer accounts                [P4]
  ├─ Shipping & delivery              [P4]
  ├─ Taxes                            [P4]
  ├─ Policies                         [P4]
  ├─ Notifications                    [P4 list, P6 editing]
  ├─ Tracking & consent               [P6]
  ├─ Reviews                          [P6]
  ├─ Custom data                      [P6]
  ├─ Plan & billing                   [P7]
  ├─ Audit log                        [P7]
  └─ API tokens · Webhooks            [P8]
```

## 4. Screen inventory

| Area | Screens | Phase |
| --- | --- | --- |
| **Authentication** | Sign up · verify email · sign in · forgot / reset password · accept invitation · MFA challenge (P7) | P1 |
| **Account** (user menu, outside every store) | Account security: two-step sign-in and recovery codes, linked accounts, sessions, sign-in history (P7) | P7 |
| **Onboarding** | Create-store wizard (name → handle → country, currency, language) → welcome page with the theme picker and sample data (P5) · setup guide with the launch on Home (P5) | P1 |
| **Products** | Product list · product editor (details, media, pricing, inventory, shipping, options and variants, SEO) · collection list · collection editor (manual picker / rule builder) · inventory table · import wizard, with a step that maps the columns of another platform's file and a checklist of what to do after it (P6-WP10) · export dialog · bulk-job list | P2 |
| **Media** | Media library · media picker (dialog used by every image field) | P2 |
| **Online store** | Theme library · theme settings form · menu editor · visual editor (P5) · domains (P5) · preferences (P5) | P3 |
| **Orders** | Order list · order detail (items, totals, payments, timeline) · fulfill dialog · refund dialog · cancel dialog · draft-order list and editor · invoice and packing slip · export dialog · abandoned checkouts (P6) | P4 |
| **Customers** | Customer list · customer detail · customer editor · segment builder (P6) | P4 |
| **Discounts** | Discount list · discount editor · usage report (P6) | P4 |
| **Settings** | One screen per entry in §3 | P1–P8 |
| **Content** | Page list and editor · blog and article editor · redirect list | P5 |
| **Analytics** | Dashboard · report viewer | P6 |
| **Billing** | Plan comparison · subscribe / change plan · invoices · payment method | P7 |

## 5. Shared interaction patterns

Every screen is built from these patterns. They are implemented once in `packages/ui` and reused.

| Pattern | Rules |
| --- | --- |
| **List page** | Title and primary action top right. Search box, filter chips and sort above the table. Filters, sort and page are stored in the URL so views can be bookmarked and shared. Row click opens the detail page. Checkbox selection reveals a bulk-action bar. A list of products, orders or customers can be kept under a name for the whole team, and opened again from **Views** (P8-WP7). Chosen products can be changed alike by a job, or, up to 25, in a table with one row per variant. Cursor pagination with "previous / next". Empty state explains the feature and offers the primary action. Where there is no room for columns a row is a card: picture and name on top, price and status below, the less important columns left out. What is needed now and then (export, import, changing all) is in the menu **More**; nothing can be exported from a list without records. |
| **Detail / edit page** | Two-column layout on desktop (main content, side summary), single column on mobile. Editing any field reveals a sticky **save bar** with "Discard" and "Save". Navigating away with unsaved changes asks for confirmation. |
| **Save conflicts** | If someone else changed the record since it was loaded, saving shows what changed and offers "reload" or "overwrite" — never a silent overwrite. |
| **Destructive actions** | Confirmation dialog naming the object and the consequence. Irreversible actions on important objects require typing the name. Where possible, offer undo in a toast instead of a dialog. Their buttons are red everywhere; what ends a store or the like is in a **danger zone** with a red border, the last part of its page, shown once the page has loaded. |
| **Pickers** | Product, collection, page, customer and media pickers are searchable dialogs with multi-select where relevant; all share one component. |
| **Long-running work** | Imports, exports and bulk edits run as background jobs: the UI shows progress, can be left and revisited, and ends with a result or downloadable error report. |
| **Feedback** | Toast for success; inline message next to the field for validation errors; page-level banner for errors that block the whole screen. Every error says what to do next. |
| **Loading** | The outline of the shell is there before the script is (`index.html`, `boot.js`), then skeletons that match the final layout. Previously loaded data stays visible while refreshing. |
| **Permissions** | Actions the user may not perform are hidden; screens they may not open show a clear "no access" page with who to ask. |
| **Plan limits** | Features outside the plan are visible but marked, with an explanation and an upgrade path at the point of use. Approaching a limit shows a warning before the limit blocks. |
| **Help** | Field-level help text for anything non-obvious; the help menu in the top bar of every screen opens the article about that screen, the help center, the support address and the status page (`src/help/` of the admin). |

## 6. Layouts

### 6.1 Admin shell

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ [≡] Store switcher ▾        Search / command palette          Help   User ▾│
├──────────────┬─────────────────────────────────────────────────────────────┤
│ Home         │  Page title                          [Secondary] [ Primary ]│
│ Orders       │  ───────────────────────────────────────────────────────────│
│ Products     │  Search · Filters · Sort                                    │
│ Customers    │  ┌─────────────────────────────────────────────────────────┐│
│ Discounts    │  │                                                         ││
│ Content      │  │   Table, cards or form sections                         ││
│ Online store │  │                                                         ││
│ Analytics    │  └─────────────────────────────────────────────────────────┘│
│ Apps         │                                                             │
│ ──────────── │                                                             │
│ Settings     │  ┌ Unsaved changes ───────────────── [ Discard ] [ Save ] ┐ │
└──────────────┴─────────────────────────────────────────────────────────────┘
```

On narrow screens the navigation collapses into a drawer and the save bar stays pinned to the bottom.

- **Navigation:** every section has an icon. Only the section being worked in shows its pages; another opens beside it with its own button ("Pages of Products"), without leaving the page. Settings are one entry at the foot of the navigation, always in the same place; their pages are on the settings page, in groups. The header and the navigation keep their place while the page scrolls.
- **Search:** in the header, and by Ctrl K or ⌘ K from any page. It finds pages by name, offers what one often comes to do (add a product, create an order) and finds products, orders and customers. It offers only what the role may open, and works by keyboard alone.
- **Width:** `Page` of `@sb/ui` has three: `full` for lists and dashboards, `form` for settings and forms (60rem) and `editor` for a form with a column beside it. All begin at the same edge as the navigation ends; nothing is centered, and the room of the scrollbar is kept, so that pages do not shift.
- **Filters** name themselves inside the control ("Status: Open"), in one row with the search. What is needed now and then is behind "More filters", which is open when one of those filters is at work.

### 6.2 Visual editor

```text
┌────────────────────────────────────────────────────────────────────────────────────┐
│ ← Exit   Theme name · Draft      Template: Home ▾     Desktop | Tablet | Mobile     │
│                                         Undo  Redo    Saved ✓   [Preview] [Publish] │
├─────────────────────┬─────────────────────────────────────────┬────────────────────┤
│ STRUCTURE           │                                         │ INSPECTOR          │
│ Header group        │                                         │ Hero               │
│  ├ Announcement bar │                                         │  Heading   [_____] │
│  └ Header           │        Live preview                     │  Text      [_____] │
│ Template            │        (the real storefront,            │  Image     [Pick ] │
│  ├ Hero         ⋮   │         in draft mode, in an iframe)    │  Height    ◯──●──◯ │
│  ├ Featured…    ⋮   │                                         │  Button    [Link ] │
│  ├ Rich text    ⋮   │        Hover outlines the section;      │                    │
│  └ + Add section    │        click selects it.                │ BLOCKS             │
│ Footer group        │                                         │  Slide 1       ⋮   │
│  └ Footer           │                                         │  Slide 2       ⋮   │
│ ─────────────────── │                                         │  + Add block       │
│ Theme settings      │                                         │                    │
└─────────────────────┴─────────────────────────────────────────┴────────────────────┘
```

Rules: the structure tree is the source of truth for order; the inspector always shows the selected section or block (or theme settings when nothing is selected); the preview is never edited directly beyond selection. On tablets the inspector becomes a sheet over the preview.

### 6.3 Checkout

```text
┌─────────────────────────────────────────────┬──────────────────────────────┐
│ [Store logo]                                │ Order summary                │
│                                             │  ▢ Item name × 2      00.00  │
│ 1  Contact          email [_____________]   │  ▢ Item name × 1      00.00  │
│                     □ Email me offers       │  Discount [_______] [Apply]  │
│ 2  Delivery         country ▾, address form │  ──────────────────────────  │
│ 3  Shipping method  ◉ Standard      00.00   │  Subtotal             00.00  │
│                     ○ Express       00.00   │  Shipping             00.00  │
│ 4  Payment          [provider-hosted fields]│  Tax                  00.00  │
│                     [        Pay now      ] │  Total                00.00  │
│ Refund policy · Privacy · Terms             │                              │
└─────────────────────────────────────────────┴──────────────────────────────┘
```

On phones the order summary collapses into an expandable bar at the top showing the total. Completed steps collapse to a one-line summary with "Change". The pay button states the amount. No header navigation, no distractions.

## 7. Key journeys

Each journey has an owner metric. A phase is not complete until its journeys pass end-to-end tests ([Testing strategy](../engineering/02-testing-strategy.md)).

| # | Journey | Steps | Success measure | Phase |
| --- | --- | --- | --- | --- |
| J1 | **Sign up → live store** | Sign up → verify email → create store → setup guide → add product → choose and customize theme → connect payments → set shipping → launch | Median ≤ 30 min in usability tests; activation rate | P1–P5 |
| J2 | **Add a product with variants** | Products → Add → title, description, images → options → variant prices and stock → save as active | ≤ 5 min for a 3 × 4 variant product with five images | P2 |
| J3 | **Customize the home page** | Online store → Customize → add section from catalog → edit text and image → reorder → preview on mobile → publish | Completed without help by ≥ 4 of 5 first-time users | P5 |
| J4 | **Shopper purchase on mobile** | Product page → choose variant → add to cart → cart → checkout (contact, address, shipping, payment) → confirmation → email | Checkout completion ≥ 50%; order placed ≤ 3 s p95 | P3–P4 |
| J5 | **Fulfill an order** | New-order email → order page → fulfill items → add tracking → shopper notified | ≤ 1 min per order | P4 |
| J6 | **Refund** | Order → Refund → choose items and amount → restock choice → confirm → shopper notified | Refund amount can never exceed the amount paid | P4 |
| J7 | **Invite staff** | Settings → Staff → invite with role → invitee accepts → sees only permitted areas | Restricted navigation verified | P1 |
| J8 | **Connect a custom domain** | Online store → Domains → add → follow DNS instructions → automatic verification → TLS active → set primary | Self-served without a support ticket | P5 |
| J9 | **Choose a plan** | Trial banner → compare plans → subscribe → invoice available | No store downtime during plan changes | P7 |
| J10 | **Support a merchant** | Platform console → find store → impersonate with reason → diagnose → end session | Every action in the audit log; merchant can see the access record | P7 |

## 8. Storefront page inventory

Themes decide the look; the platform fixes the routes, the data each page receives and the cache class. Details are in [Storefront & theme engine](../architecture/05-storefront-and-theme-engine.md).

| Route | Template | Typical sections | Cache class |
| --- | --- | --- | --- |
| `/` | `index` | Hero, featured collection, collection list, rich text | Public |
| `/products/{handle}` | `product` | Product main (gallery, price, variants, buy buttons), recommendations | Public |
| `/collections` | `list-collections` | Collection grid | Public |
| `/collections/{handle}` | `collection` | Banner, filters, product grid, pagination | Public |
| `/search` | `search` | Search form, results, filters | Public, short-lived |
| `/pages/{handle}` | `page` | Page content, contact form | Public |
| `/blogs/{blog}` · `/blogs/{blog}/{article}` | `blog` · `article` | Article list, article body | Public |
| `/policies/{type}` | `policy` | Policy text | Public |
| `/cart` | `cart` | Cart items, totals, checkout button | Private, never cached |
| `/checkout/*` · `/orders/{token}` · `/orders/{token}/reviews` | First-party pages | Checkout steps, order status, reviews of what was bought | Private, never cached |
| `/account/*` | First-party pages | Sign in, orders, addresses, profile | Private, never cached |
| `/password` | `password` | Coming-soon message, password form | Public |
| any unknown path | `404` | Not-found message, search, featured products | Public |

## 9. Design system

One design system for the admin, the editor chrome, checkout and email; themes have their own tokens driven by merchant settings.

| Layer | Content |
| --- | --- |
| **Tokens** | Color (semantic: surface, text, border, accent, success, warning, danger — each with accessible pairs), type scale, spacing scale (4 px base), radii, shadows, motion durations. Defined as CSS variables; a dark theme is a second set of values for the same tokens. The neutrals are cool greys beside one blue accent, and that accent (`accent-soft`) also marks what is current or chosen: the page in the navigation, the section in the editor, the row in a picker. Pages lie on a slightly toned canvas and their content on raised cards, whose border, radius (12 px) and shadow are one utility (`surface-card`); fields and buttons have 8 px; statuses are soft pairs (`success-soft` with `on-success-soft`). The admin and the console use Inter and, for Persian, Vazirmatn, both served by the platform itself. |
| **Appearance** | Light, dark, or the same as the device, chosen in the user menu and kept in the browser; light without a choice. |
| **Primitives** | Button, link, input, textarea, select, combobox, checkbox, radio, switch, slider, date picker, color picker, tag, badge, tooltip, popover, dialog, drawer, toast, tabs, accordion, skeleton, progress. Built on accessible headless primitives. Buttons have one text size in both heights (36 and 32 px; 44 px on touch). A link with a line to itself is colored and underlined when pointed at; one inside a sentence is always underlined. Fields of a form have a border of 3:1 against the page; the filters above a list have the softer border of buttons, since their icon and words already tell what they are. Solid red is for the button that carries out a deletion or a suspension; what only opens the question is outlined. |
| **Composites** | Page header, data table (sorting, selection, column visibility), filter bar, save bar, empty state, resource picker, media picker, rich-text editor, money input, address form, timeline, stat card, chart. |
| **Icons** | One outline icon set, used at 16 / 20 / 24 px. Icons that convey direction mirror in right-to-left. |
| **Content style** | Sentence case for all headings and buttons. Buttons name the action ("Save product", not "OK"). Numbers, money and dates always through formatters, never string-built. The admin writes the unit after the amount, without empty decimals (`2,850,000 IRR`), shortens amounts on an axis (`1M`) and groups digits while an amount is typed; in Persian, days are those of the Persian calendar, in fields too. |

## 10. Rules for every UI change

- **Accessibility:** semantic HTML first; visible focus; all functionality by keyboard; labels on every control; color is never the only signal; contrast ≥ 4.5:1 for text; drag-and-drop always has a keyboard and menu alternative; dialogs trap and restore focus.
- **Localization:** no hard-coded strings; no concatenated sentences; layouts tolerate text 40% longer than English; logical CSS properties only (`margin-inline-start`, not `margin-left`); numerals, dates and money through `Intl`.
- **Responsiveness:** design for 360 px first, then enhance; touch targets ≥ 44 px.
- **Performance:** no layout shift when data arrives; lists longer than 100 rows are paginated or virtualized; images always have dimensions.
- **Testing:** each new screen ships with an end-to-end happy path, an automated accessibility check, and a right-to-left visual check.
