# @sb/sdk

The TypeScript SDK of the Admin API and the Storefront API for other people's programs (API-007; [API design §12](../../docs/architecture/04-api-design.md#12-openapi-and-sdks), [ADR-026](../../docs/adr/0026-api-tokens-belong-to-the-store.md)). How to use it is a page for developers: [`apps/web/content/developers/sdk.md`](../../apps/web/content/developers/sdk.md).

It differs from `@sb/api-client`, which is for our own front ends: this package depends on nothing, carries no schemas, and has only the operations that an API token or a publishable key can call.

| Where | Holds |
| --- | --- |
| `src/client.ts` | The one client behind both: addresses, credentials, repeating, errors, the warning about deprecated operations |
| `src/admin.ts` · `src/storefront.ts` | What is exported for each API |
| `src/generated/` | Types and the table of operations. Never edit them: `pnpm gen:sdk` writes them, and a test fails when they no longer fit the contracts |
| `scripts/openapi-types.ts` | The generator. It refuses parts of JSON Schema that our contracts do not use, so that nothing becomes `unknown` unnoticed |

## Changing and releasing it

1. After a change of a contract run `pnpm gen:sdk`, and write what changed into `CHANGELOG.md` and into the portal's `changelog.md`.
2. Raise the version by semantic versioning. A new field or operation is a minor version.
3. `pnpm --filter @sb/sdk build` writes `dist/`, which is what a published package holds (`publishConfig.exports`).

**It is not published.** The package is private until the owner has chosen its name on npm; publishing is theirs to do.
