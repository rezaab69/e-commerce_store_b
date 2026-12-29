# Changelog

What changed in the APIs and the SDK, the newest first.

## 29 December 2026

- **New:** apps, which stores install with OAuth 2.0 and PKCE, with events of their own and a page inside the admin. See [Apps](apps).
- **New:** partner profiles, and free development stores to build in. A store says with `isDevelopment` whether it is one.
- **New:** themes made by partners, with a command-line tool and a review. See [Themes](themes).
- **New:** `POST /admin/v1/stores/{storeId}/themes/{themeId}/update` prepares the next major version of a store's theme as a draft.
- **New:** the marketplace: partners send apps for review, and stores find and install the listed ones. See “List your app” in [Apps](apps).
- **New:** `extensions` of apps: blocks, windows and pixels on the pages of a store. See “Add to a store's pages” in [Apps](apps).
- **New:** `appExtensions` in the store of the Storefront API, and the setting type `app_block` for themes.
- **Changed:** the `returnUrl` of a payment may be on an address that the publishable key is limited to. See [Storefronts of your own](storefront-api).
- **Changed:** a listed app gets no permission in stores of others that was not reviewed.
- **Changed:** development stores have API access, for tokens, webhooks and custom apps.

## 28 December 2026

The Admin API is open to programs of merchants, and tells them what happens.

- **New:** webhooks, with signed deliveries, a log and a way to send any of them again. See [Webhooks](webhooks).
- **New:** API tokens for the Admin API, with permissions, an end, rotation, and usage for each token.
- **New:** `apiTokenId` in the entries of the audit log says which token made a change. The type of the actor is then `app`.
- **New:** deprecated operations answer with the headers `Deprecation` and `Sunset`. There is none yet.
- **New:** the TypeScript SDK 1.0.0 for the Admin API and the Storefront API.
