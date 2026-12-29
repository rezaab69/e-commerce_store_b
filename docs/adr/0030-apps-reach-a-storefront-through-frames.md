# ADR-030: What an app adds to a storefront runs in a frame of its own

- **Status:** Proposed (accepted when the owner merges P8-WP6)
- **Date:** 2026-12-29
- **Relates to:** [ADR-027](0027-apps-are-oauth-clients-installed-per-store.md), [ADR-028](0028-partner-themes-are-reviewed-and-built-in.md), [ADR-029](0029-listed-apps-are-limited-to-what-was-reviewed.md), API-008, SFR-011, SFR-012

## Context

P8-WP6 lets apps add blocks, widgets and scripts to a store's pages, "under the store's consent rules". Elsewhere this usually means a script tag of the app in the shop's page. On this platform the pages of a store share one origin with its cart, its checkout and the shoppers' accounts. A script of somebody else in that origin could read an account page, change the cart, or put its own form over the checkout, and the review of an app cannot prevent it: the script comes from the app's server and can change after the review.

The storefront also has a JavaScript budget per template (NFR-PERF-06), which other people's scripts would not keep.

## Decision

1. **No code of an app runs in the page.** What an app adds is a document at an address of the app, shown in an `iframe` with `sandbox="allow-scripts allow-forms allow-popups"` and never `allow-same-origin`. Its origin is opaque: no access to the page, to cookies or to storage. This is what custom HTML and the merchant's own frames do already (storefront §15).
2. **An app declares its extensions** with its definition: a handle, a name, an `https` address, the category of consent it needs (`none`, `analytics` or `marketing`), and one of three kinds, at most ten in all:
   - a **block** is placed in a template by the merchant, as the section “App block” or as a block of a product section, where the theme offers it. It asks for no consent, because the merchant puts it there as part of the page;
   - an **embed** is a small window in a corner of every page, such as a chat. It may need consent;
   - a **pixel** is invisible and is told what happens on the pages: views, additions to the cart, the start of a checkout and purchases. It always needs consent.
3. **Nothing appears because an app was installed.** A block appears where it is placed. Embeds and pixels are off until somebody who manages the store's apps switches them on.
4. **The storefront is where consent is enforced.** The frame of an embed or a pixel is not in the page, and nothing is asked of the app's server, before the visitor may be measured for its category (SFR-011).
5. **A frame is told little.** Its address carries the store, the language, the kind of page, and the product or collection the page is about. Messages carry its colors to it, its size back, and to pixels the same events that the merchant's own pixels get. Nothing about the shopper is in any of them.
6. **Never on the checkout, an account page or an order's page.** A purchase reaches pixels through the store's own page that the order's page frames, as for the other pixels (security §10).
7. **Extensions are part of what is reviewed and agreed to.** Stores of other organizations get those of the listing, address included (ADR-029). A store keeps the extensions it agreed to until it agrees again; what the app no longer declares disappears everywhere.

## Alternatives considered

- **Script tags with a content security policy and integrity hashes.** The hash pins the first file only, and a script inside the origin needs no other host to do harm.
- **Running app code in a worker with a proxied DOM.** It keeps the origin safe in theory, but every page would pay for the proxy, and few widgets work in it unchanged.
- **App code in themes, built in like partner themes.** Safe, but every change of an app would wait for a release of the platform.

## Consequences

- An app cannot restyle the page, read the page or move elements. Apps that need this have to be themes, or sections of themes.
- A frame of an opaque origin has no storage, so a widget that wants to know a returning visitor asks the visitor.
- The cost of a frame is its own: it loads lazily and after the page, and does not count against the page's scripts.
- The pages of a store are kept in caches, so a frame of an app that was stopped can stay on some of them for up to an hour.
- What an app's server answers can change after the review. It stays in its frame.
- `frame-src` cannot be limited to a list, because the address is the app's choice; the sandbox carries the protection.

**Revisit when** partners show a need that a frame cannot meet, and a way to meet it without the store's origin.
