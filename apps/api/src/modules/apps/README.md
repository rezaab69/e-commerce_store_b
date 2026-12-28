# The apps module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the programs that merchants let into their stores. For now these are API tokens (API-004; [ADR-026](../../../../../docs/adr/0026-api-tokens-belong-to-the-store.md)); OAuth apps come with P8-WP3. It serves `/admin/v1/stores/{storeId}/api-tokens` and owns `tenant.api_tokens` and `tenant.api_token_usage` ([data model §9](../../../../../docs/architecture/03-data-model.md#9-operations)).

| Folder            | Holds                                                             | Must not               |
| ----------------- | ----------------------------------------------------------------- | ---------------------- |
| `application/`    | One use case per command or query; the ports the module needs     | Know about HTTP or SQL |
| `infrastructure/` | Repositories and provider adapters                                | Contain business rules |
| `interface/`      | Controllers bound to contracts, job processors, event subscribers | Contain business rules |

Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.

## How it works

| Concern         | Where                           | Rule                                                                                                                                                                                           |
| --------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Managing tokens | `application/api-tokens.ts`     | Nobody gives a token more than they may do themselves. The secret is answered once; its SHA-256 and last four characters are kept. At most 25 in use in a store                                |
| Admission       | `application/token-access.ts`   | Asked in the database for every request, so revoking works at once. The `tenancy` module calls it for a request with a `Bearer` token; then come the store's status and the route's permission |
| Rate limits     | `interface/token-clients.ts`    | A token that was admitted in the last five minutes has a bucket of its own in the store; any other draws from the bucket of its address, so that guessing gains nothing                        |
| Usage           | `application/usage-recorder.ts` | Counted in memory by token, operation and day, and added to the table every 30 seconds and when the process stops. Kept 90 days (`scheduled.retention`)                                        |
| The audit log   | `ApiTokenNames`                 | The `audit` module asks for the names of tokens, revoked ones included                                                                                                                         |

Tests: `application/*.test.ts` run the rules in memory; `api-tokens.int.test.ts` runs tokens against PostgreSQL and the whole API; the permission matrix (`src/authorization.int.test.ts`) and the isolation suite (`src/isolation.int.test.ts`) send tokens to every route.
