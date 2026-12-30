# The apps module

What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map): the programs that merchants let into their stores. These are API tokens (API-004; [ADR-026](../../../../../docs/adr/0026-api-tokens-belong-to-the-store.md)) and apps (API-006; [ADR-027](../../../../../docs/adr/0027-apps-are-oauth-clients-installed-per-store.md)). It serves `/admin/v1/stores/{storeId}/api-tokens`, `/app-installations` and `/app-authorizations`, `/admin/v1/organizations/{orgId}/apps` and `/oauth/v1`. It owns `platform.apps`, `tenant.app_installations`, `tenant.app_codes`, `tenant.app_tokens`, `tenant.api_tokens` and `tenant.api_token_usage` ([data model §3 and §9](../../../../../docs/architecture/03-data-model.md)).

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

### Apps

| Concern | Where | Rule |
| --- | --- | --- |
| Registering apps | `application/organization-apps.ts` | Owners and admins of an organization. A custom app is for one store of it, whose plan includes API access; a partner's app needs a partner profile. The client secret is sealed, since it signs |
| Consent | `application/app-consent.ts` | Nobody gives an app what they may not do. An address the app did not register gets nobody sent to it |
| Tokens | `application/app-grants.ts` | Codes work once within a minute, with PKCE and the client secret. A refresh token is replaced at every use; one used again ends them all |
| Admission | `application/token-access.ts` | As for API tokens: asked in the database at every request. What counts is what the store gave and the app is registered for now |
| Installed apps | `application/app-installations.ts` | Uninstalling ends the tokens at once and records `app.uninstalled`. Session tokens for an app's page last a minute |
| Events | `application/app-listeners.ts` | The `webhooks` module asks here, for each event and each delivery, where an app listens and with what secret |

`TenancyModule` does not know this module: it asks `ProgramAccess` (`runtime/tenant/program-access.ts`), where this module registers itself.

Tests: `application/*.test.ts` run the rules in memory; `api-tokens.int.test.ts` runs tokens against PostgreSQL and the whole API; `apps.int.test.ts` installs and uninstalls the sample app that the developers' guide prints; the permission matrix (`src/authorization.int.test.ts`) and the isolation suite (`src/isolation.int.test.ts`) send tokens to every route.
