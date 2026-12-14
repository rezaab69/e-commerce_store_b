# ADR-020 — The Storefront API is a module of its own, above the modules it reads

- **Status:** Proposed
- **Date:** 2026-12-14
- **Deciders:** to be confirmed in the pull request of P3-WP3

## Context

The Storefront API (API-002) answers with data of several modules at once: a product card needs the catalog, the media library and inventory; a filtered collection page also needs the search engine; the store's profile needs tenancy, domains and themes. The module map of [system architecture §6.1](../architecture/01-system-architecture.md#61-module-map) named no owner for it. Its routes also share rules that the Admin API does not have: the store comes from a credential, only published content is visible, and every answer carries cache tags.

## Decision

A module `storefront` serves the Storefront API's reading routes. It sits in the top tier of `apps/api/module-tiers.json`, so it may read every module and none may import it.

- It owns the publishable keys (`platform.publishable_keys`) and the admission of requests: which credential reaches which store.
- **What shoppers may see is decided below it**, by the module that owns the data: `StorefrontCatalog` in the catalog and `ShownThemes` in themes return active products, published collections and the published theme only. The storefront module cannot ask them for anything else, so a new route cannot forget the rule.
- The search engine answers with identifiers only. The products are read again from the catalog, which applies the rule once more, so an index that is behind can make a page shorter but never show a draft.
- Service and preview tokens are HMAC-SHA256 tokens of our own (`@sb/contracts/signed-token`), each bound to an audience, with key rings for rotation. They are made and checked only by the platform's own processes.

## Alternatives considered

- **Storefront routes inside each module** (catalog serves products, themes the theme). No new module, but a product card needs inventory and search, which depend on the catalog: the dependency would be circular, and admission and cache rules would be repeated in every module.
- **The storefront server reads the database.** Breaks API-first (ADR-005), and headless storefronts would see another API than ours.
- **JSON Web Tokens for the service token.** A standard, and a library with algorithm negotiation to configure safely, for a token that no third party reads.

## Consequences

- One place to look for what a storefront can do; cart and checkout routes (P4) are added by their own modules, with the same admission.
- The module depends on seven others; a change to their read interfaces shows up here, and in its integration tests.
- Two more secrets to provision and rotate: `STOREFRONT_SERVICE_KEYS`, shared with the storefront server, and `PREVIEW_TOKEN_KEYS`, the API's alone.

## Revisit when

A third party has to sign or check these tokens, or the Storefront API is deployed apart from the Admin API.
