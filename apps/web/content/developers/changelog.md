# Changelog

What changed in the APIs and the SDK, the newest first.

## 28 December 2026

The Admin API is open to programs of merchants.

- **New:** API tokens for the Admin API, with permissions, an end, rotation, and usage for each token.
- **New:** `apiTokenId` in the entries of the audit log says which token made a change. The type of the actor is then `app`.
- **New:** deprecated operations answer with the headers `Deprecation` and `Sunset`. There is none yet.
- **New:** the TypeScript SDK 1.0.0 for the Admin API and the Storefront API.
