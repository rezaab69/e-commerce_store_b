# API Design

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [System architecture](01-system-architecture.md) · [Data model](03-data-model.md) · [Security & compliance](07-security-and-compliance.md)

The APIs are the product's primary interface: the admin and the storefront are ordinary clients of the same surfaces offered to third parties ([ADR-005](../adr/0001-foundational-decisions.md)). This document fixes the conventions all endpoints follow and catalogs the endpoints of the v1 scope. The generated OpenAPI document is authoritative for field-level detail once it exists.

## 1. API surfaces

| Surface | Base path | Consumers | Authentication | First ships |
| --- | --- | --- | --- | --- |
| **Auth API** | `/auth/v1` | Admin app | None, then session cookie | P1 |
| **Admin API** | `/admin/v1` | Admin app; merchants' programs; apps (P8-WP3) | Session cookie; API token; access token of an app | P1 |
| **OAuth API** | `/oauth/v1` | Servers of apps | The client secret of the app | P8 (P8-WP3) |
| **Storefront API** | `/storefront/v1` | First-party storefront server; headless storefronts | Service token (first-party); publishable key (headless); cart and customer tokens | P3 |
| **Platform API** | `/platform/v1` | Platform console | Staff session with a second factor, in a cookie of its own; a staff role per route (security §13) | P7 |
| **Inbound webhooks** | `/webhooks/{kind}/{provider}/…` | Payment, billing and domain providers | Provider signature | P4 |
| **Outbound webhooks** | Merchant or app endpoints | Third parties | Platform signature | P8 (merchants' own since P8-WP2, apps' since P8-WP3) |

All surfaces are served by the `api` process at `api.<PLATFORM_DOMAIN>`. Browsers on store domains never call it directly: the storefront server acts as their backend-for-frontend, so shopper cookies stay first-party on the store's own domain.

## 2. Conventions

| Topic | Rule |
| --- | --- |
| Style | REST over HTTPS; JSON request and response bodies only (other bodies answer `415`; the OAuth API takes forms, as RFC 6749 asks), at most 1 MiB; UTF-8 |
| Resources | Plural nouns; nesting only for true ownership (`/orders/{id}/refunds`); actions that are not CRUD are sub-resources named by verb (`/orders/{id}/cancel`) |
| Methods | `GET` read · `POST` create or act · `PATCH` partial update · `PUT` full replacement of a document (templates, settings) · `DELETE` remove |
| Field names | `camelCase` in JSON (database columns are `snake_case`) |
| Identifiers | TypeIDs as strings: `prod_01jcz7m3k8e4rt5v6w7x8y9zab` |
| Timestamps | ISO 8601 in UTC with milliseconds: `2026-11-15T10:24:31.123Z` |
| Money | Object with integer minor units and currency: `{ "amount": 12900, "currency": "USD" }` |
| Absent values | Optional fields are `null` in responses, never omitted; in `PATCH`, an omitted field is unchanged and `null` clears it |
| Enumerations | Lower `snake_case` strings; clients must tolerate unknown values |
| Status codes | `200` read or update · `201` created · `202` accepted for background work · `204` no content · `4xx` client problem · `5xx` server problem |
| Tenant | Admin routes carry the store in the path: `/admin/v1/stores/{storeId}/…`. Storefront routes resolve the store from the credential |
| Request identifier | Every response carries `X-Request-Id: req_<TypeID>`, also in problem details and on every log line of the request. The API always creates it; a client cannot set it |
| Tracing | A W3C `traceparent` header is continued; without one the API starts a trace (OpenTelemetry; infrastructure §8). The request's server span is named by the route template and records neither the path nor the query string |
| Caching | Responses send `Cache-Control: no-store` unless the route sets its own policy |

## 3. Contracts

Every route is defined once, as a contract in `packages/contracts`. The server binds a handler to it (which applies validation, the permission check and documentation); first-party clients infer request and response types from it; the OpenAPI document is generated from it.

```ts
// packages/contracts/src/admin/products.ts — illustrative
export const createProduct = defineRoute({
  operationId: 'createProduct',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/products',
  summary: 'Create a product',
  permission: 'products:write',
  audit: 'product.created',
  params: z.object({ storeId: StoreId }),
  body: ProductCreate,
  responses: { 201: Product, 409: Problem, 422: Problem },
});
```

A build check fails if a controller route has no contract, a contract has no handler, or a route declares no permission. The first two are checked when the API starts, so every test that starts it and every deployment fails on a mismatch; the permission check comes with the permission catalog (P1-WP4). The handler receives the validated input; its result is serialized through the response schema, so fields the contract does not declare are never sent. `packages/contracts/README.md` describes how to define a route.

## 4. Authentication

| Client | Mechanism |
| --- | --- |
| **Admin app** | Opaque session token in a `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Lax`). Sessions are stored server-side, hashed, and revocable. State-changing requests must carry an allowed `Origin` and the custom header `X-Requested-With` (any value), which together defeat cross-site request forgery (security §6.3) |
| **First-party storefront server** | `Authorization: Bearer` with a signed service token (five minutes, audience `sb-storefront-api`; `@sb/contracts/signed-token`) that names the request's host or the store. Forwards the shopper's cart token (`X-Cart-Token`) and customer session token (`X-Customer-Token`) as headers, and names the shopper's address in `X-Shopper-IP`, which is believed only beside a service token |
| **Headless storefront** | `X-Publishable-Key`: a key identifying the store (safe to expose in a browser), limited to chosen origins if the merchant wants, plus cart and customer tokens returned by the API |
| **Shopper** | Customer session token issued after one-time email code verification; valid for one store only |
| **API token** (P8-WP1) | `Authorization: Bearer sbt_…`: a token of one store, limited to chosen permissions, rotated with an overlap ([ADR-026](../adr/0026-api-tokens-belong-to-the-store.md)). It opens the Admin API's routes of that store, except those whose permission is for people only (`PERSON_ONLY_PERMISSIONS`) that ask for a fresh proof (`stepUp`), or that are about the person who calls (`personOnly`). Together with a session cookie, unknown, expired, revoked or of another store it answers `401`; on a route for people, `403`; when the plan lacks `api.access`, `403 plan_limit_exceeded` |
| **App** (P8-WP3) | OAuth 2.0 authorization code with PKCE (S256 only) and a client secret ([ADR-027](../adr/0027-apps-are-oauth-clients-installed-per-store.md)). Someone who may manage apps agrees at the admin's `/apps/authorize`; the app exchanges the code at `POST /oauth/v1/token`. `Authorization: Bearer sba_…` lasts an hour and opens what an API token opens, within what the store agreed to and the app is registered for now. The refresh token is replaced at every use |
| **An app's page in the admin** (P8-WP3) | The page asks the admin for a session token: a JWT signed with the client secret, valid for a minute, naming the store and the person. It opens nothing at the platform: the app's own server checks it |
| **Platform staff** (P7) | Separate session realm on a separate origin; single sign-on and MFA mandatory |
| **Provider webhooks** | Signature verification with the secret of the matching provider configuration; raw body preserved for verification |

A Storefront API request carries exactly one of the two credentials, and its store is the credential's, never a part of the address. No credential, two of them, or a wrong one answers `401`; a host or store that does not exist, `404`; a key used from an origin it does not allow, `403` (a request without `Origin` comes from a server and is accepted). A `suspended` or `closed` store answers `403` with `meta.storeStatus` on every route but `GET /store`, from which a storefront learns which page to show. `X-Preview-Token` (an hour, one draft theme of one store, made for one staff member) adds the draft to what the theme routes answer; one that does not fit the store answers `401`.

## 5. Authorization

- Permissions are `resource:action` strings defined in contracts (`PERMISSIONS` in `packages/contracts/src/permissions.ts`), for example `products:write`, `orders:refund`, `themes:publish`.
- Every admin route declares exactly one required permission in its contract (`permission`, emitted as `x-permission` in the OpenAPI document). The default is deny: `defineRoute` refuses an Admin API route without one, a route of a store whose permission is not in the catalog or that does not declare `403`, and a permission on any other surface. Admin routes outside every store (`/me`, `/organizations…`, `/stores`, store creation) declare `account`: they need a session, and check the caller's organization role themselves.
- A request is allowed when the caller is a member of the store **and** their role (or token scope) includes the permission **and** the store's plan includes the feature. The tenant interceptor checks session (`401`), membership (`404`) and permission (`403 forbidden`, with `meta.permission`) in that order, before validating the input.
- Membership: an organization's `owner` is an Owner and its `admin` an Admin of every store of the organization; an organization `member` enters only the stores where they have a `store_members` row. A person's permissions in a store are the union of the role their organization role gives and their store role. The creator of a store becomes its Owner member, and every store keeps at least one Owner member: the last one can be neither removed nor given another role.
- Giving or taking the Owner role, including inviting an Owner, needs `store:transfer`, which only Owners hold.
- `GET /admin/v1/me` returns the caller's stores with effective permissions, entitlements and feature flags, and the flags outside every store, so the admin can shape its navigation.
- Every Admin API route that changes something (any method but `GET`) declares its audit action in its contract (`audit: '<resource>.<past-tense verb>'`, for example `member.removed`, emitted as `x-audit`), and `defineRoute` refuses such a route without one. The one exception is a `POST` that only calculates, which says `changesNothing: true` instead. No other route declares one. For a route of a store the entry is recorded in the store's audit log by the interceptor, in the request's unit of work, after the handler succeeded; account-level routes record theirs in their use cases (security §12).

| Resource | Actions |
| --- | --- |
| `store` | `read`, `manage`, `transfer` (Owner only), `close` (Owner only) |
| `staff` | `manage` |
| `billing` | `manage` |
| `products`, `collections` | `read`, `write`, `delete` |
| `inventory` | `read`, `write` |
| `media` | `read`, `write` |
| `orders` | `read`, `write`, `fulfill`, `refund`, `export` |
| `customers` | `read`, `write`, `export`, `erase` |
| `discounts` | `read`, `write` |
| `content` | `read`, `write` |
| `themes` | `read`, `write`, `publish` |
| `domains` | `manage` |
| `settings` | `read`, `write` |
| `payments` | `manage` |
| `analytics` | `read` |
| `audit` | `read` |
| `apps` | `manage` (API tokens) |

System roles: **Owner** (everything, including ownership transfer and store closure), **Admin** (everything except those two). Staff presets: *Catalog manager*, *Order fulfiller*, *Marketer*, *Designer*, *Analyst (read-only)*. Their permissions are `ROLE_DEFINITIONS` in the contracts; migration `0004` seeds the same rows as shared roles (`platform.roles` with no store), and an integration test keeps the two equal. Every preset includes `store:read`.

| Preset | Permissions besides `store:read` |
| --- | --- |
| Catalog manager | `products`, `collections`: read, write, delete · `inventory`, `media`: read, write |
| Order fulfiller | `products:read`, `inventory:read`, `customers:read` · `orders`: read, write, fulfill |
| Marketer | `products:read`, `collections:read`, `media:read`, `customers:read`, `analytics:read` · `discounts`, `content`: read, write |
| Designer | `products:read`, `collections:read` · `media`, `content`: read, write · `themes`: read, write, publish |
| Analyst (read-only) | every `read` permission |

A store can compose **roles of its own** (P8-WP7; `createRole`, `updateRole`, `deleteRole`, with `staff:manage`), at most 50, from every permission but the two of Owners. A permission brings what it is no use without: `store:read`, and the `read` of what it changes. Nobody can put into a role, take out of one or give somebody a role with what they may not do themselves. A role that a member or an open invitation has cannot be deleted. The shared roles never change. The authorization matrix has two such roles, which between them hold every permission that such a role may have.

## 6. Requests

### 6.1 Lists

```http
GET /admin/v1/stores/{storeId}/products?status=active&tag=sale&q=shirt&sort=-updatedAt&limit=25&cursor=eyJ1…
```

| Feature | Rule |
| --- | --- |
| Pagination | Cursor-based (keyset). `limit` defaults to 25, maximum 100. The response carries `page.nextCursor`, `null` on the last page. Cursors are opaque and stable under concurrent writes; a cursor belongs to the list and sort that issued it, and any other answers `422` with the field `cursor` (`invalid_cursor`) |
| Filtering | Explicit, documented query parameters per endpoint. Ranges use brackets: `createdAt[gte]=2026-01-01` |
| Search | `q` for free-text search where supported |
| Sorting | `sort=field` ascending, `sort=-field` descending; only documented fields |
| Expansion | `expand=variants,media` includes related resources that are otherwise returned as references |

A list's contract builds these parameters with the helpers of `packages/contracts/src/list.ts` (`pageQuery`, `sortParam`, `expandParam`, `rangeFilter`, `searchParam`) and answers `listOf(Item)`. The API pages with a keyset over the sort columns followed by the identifier (`runtime/database/keyset.ts`), fetching one row more than the page to know whether another follows.

```json
{
  "data": [ { "id": "prod_01jcz7m3k8e4rt5v6w7x8y9zab", "title": "Linen shirt" } ],
  "page": { "nextCursor": "eyJ1…", "hasMore": true }
}
```

### 6.2 Concurrency, idempotency and background work

| Mechanism | Rule |
| --- | --- |
| **Optimistic concurrency** | Versioned resources (`versioned: true` in the contract) return their `version` as a strong `ETag` (`"3"`). A `PATCH`, `PUT` or `DELETE` of one must send `If-Match` with it: without one the answer is `428 precondition_required`, with anything but an `ETag` of this API `400`. The handler receives the version as `expectedVersion` and changes the row only while it has it; otherwise it calls `versionConflict(current)`, and the client receives `412 version_conflict` with the resource as it is now in `current`, and its `ETag`, so that it can show the conflict |
| **Idempotency** | `Idempotency-Key` header (1–255 visible ASCII characters) on the `POST` routes of the Admin and Storefront APIs. Required (`idempotency: 'required'`, `400` without it) for payment sessions, cart completion, refunds, order actions and bulk jobs; optional elsewhere. The Auth API takes none: its responses set cookies, which are never stored. Keys are scoped to the route, the store and the caller (the user, or the session outside a store). The request claims its key before the handler runs; a successful response is stored for 24 hours — for a route of a store in the unit of work of the change, so that the two commit together — and replayed, with `Idempotent-Replayed: true`, for the same key and payload; the same key with a different payload returns `409 idempotency_conflict`, and a retry while the first request still runs `409 conflict`. A failed request releases its key, and a claim left by a process that stopped is taken over after two minutes. Expired keys are deleted nightly. A cart route's keys are scoped to the store and the cart's token; A signed-in shopper's keys are scoped to the store and the session's token. `POST /carts`, `POST /carts/claim` and `POST /customers/auth/verify` take none (`idempotency: 'never'`), since their answers hold a token, which is never stored |
| **Background work** | Imports and exports are bulk jobs (`job_…`), run by the worker and polled with `GET /bulk-jobs/{id}`. Creating one (`idempotency: 'required'`) answers `201` with the job; an import's job also carries a pre-signed `PUT` for its CSV file and waits (`awaiting_file`) until `POST /bulk-jobs/{id}/start` answers `202`. A job is `queued`, `running`, then `succeeded`, `failed` (a reason for the file as a whole, such as `invalid_header` or `too_many_rows`) or `cancelled`; rows that fail do not fail the job but are counted in its `summary` and listed in an error report. At most two jobs run at once in a store (§8), and a job and its files are kept 7 days |
| **File uploads** | Never through the API process. The client requests an upload slot, uploads directly to object storage, then confirms |

## 7. Errors

Errors use RFC 9457 problem details (`application/problem+json`) with a stable machine-readable `code`.

```json
{
  "type": "https://docs.<PLATFORM_DOMAIN>/errors/validation_error",
  "title": "Validation failed",
  "status": 422,
  "code": "validation_error",
  "detail": "One or more fields are invalid.",
  "requestId": "req_01jd2k9v5xq3m8y2b7c4d6f0gh",
  "errors": [
    { "path": "variants[0].price.amount", "code": "too_small", "message": "Must be zero or greater." }
  ],
  "meta": {}
}
```

`errors` lists every invalid field at once; it is empty for other problems. `meta` holds non-sensitive facts about the failure, such as the `entitlement` behind `plan_limit_exceeded`; it is empty when there are none.

New codes are additive (§9). A client handles a `code` it does not know by the HTTP status; the typed client (`@sb/api-client`) then gives `ApiError.problem` as `null` and keeps the status.

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `bad_request` | Malformed request, such as a body that is not valid JSON |
| 401 | `unauthenticated` | Missing or invalid credentials |
| 403 | `forbidden` | Authenticated but not permitted |
| 403 | `plan_limit_exceeded` | The store's plan does not allow this; `meta` names the `entitlement` and, for a limit, the `limit` |
| 403 | `store_out_of_service` | The store is suspended or closed (`meta.status`): it can be read, exported and paid for, not changed (system architecture §7.7) |
| 401 | `mfa_required` | The password was right; the session waits for the second factor (`POST /auth/v1/mfa/challenge`) |
| 403 | `mfa_enrollment_required` | The store's organization requires a second factor, and this account has none |
| 403 | `reauthentication_required` | The action needs a proof of who is there from the last 15 minutes: `POST /auth/v1/reauthenticate` with what `meta.method` names (`password` or `code`), then the same request again |
| 404 | `not_found` | Resource does not exist **or belongs to another store** — indistinguishable by design. Also an unknown route, and a path parameter no resource can have (a malformed identifier) |
| 409 | `conflict` | Uniqueness or state conflict (for example a duplicate handle) |
| 409 | `idempotency_conflict` | Idempotency key reused with a different payload |
| 409 | `insufficient_stock` · `cart_locked` | Commerce state conflicts |
| 412 | `version_conflict` | `If-Match` does not match the current version; `current` holds the resource as it is now |
| 428 | `precondition_required` | A change to a versioned resource without `If-Match` |
| 413 | `payload_too_large` | The request body exceeds 1 MiB; files go straight to object storage (§6.2) |
| 415 | `unsupported_media_type` | The request body is not JSON |
| 422 | `validation_error` · `discount_not_applicable` | Semantically invalid input: invalid query parameters or body fields |
| 429 | `rate_limited` | Too many requests; see `Retry-After` |
| 402 | `payment_failed` | The payment provider declined; response carries a shopper-safe reason |
| 500 | `internal_error` | Unexpected failure; `requestId` identifies it in logs |
| 503 | `provider_unavailable` | A required external provider is unavailable |

Error messages never include secrets, stack traces, SQL, or information about other stores. Each code maps to exactly one status. Problems are built in one place, the API's exception filter: expected failures keep their code and message; any other exception is a defect, logged with its stack and answered as `internal_error` with a generic message.

## 8. Rate limiting

Token-bucket limits in Valkey, per store and per client, with standard headers on every limited response: `RateLimit-Limit` (the bucket's size), `RateLimit-Remaining` (whole tokens left), `RateLimit-Reset` (seconds until the bucket is full again), and `Retry-After` (seconds until a token is back) on `429`. The client is the session when the request carries one, otherwise the IP address (behind `TRUST_PROXY_HOPS` proxies); a route under `/stores/{storeId}` has a bucket per store and client. Keys are hashed, so Valkey holds no address, token or store identifier. The limit is checked before the body is read. While Valkey is unreachable each API process keeps its own buckets (system architecture §15). The system routes (`/healthz`, `/readyz`, `/version`) are not limited.

| Surface | Initial limit (tuned from production data) |
| --- | --- |
| Auth API | 20 requests/s per client, burst 40, for every request; besides, 5 attempts per minute per IP and per account on sign-up, sign-in and password resets, with progressive delay (identity module) |
| Admin API | 20 requests/s per store per client, burst 40. Each API token and each installed app is a client of its own; one that is not known counts per IP address (P8-WP1) |
| OAuth API | 20 requests/s per client address, burst 100 (P8-WP3) |
| Storefront API — headless | 50 requests/s per store per IP, burst 100; requests without a known credential count per IP alone, so made-up keys share one bucket |
| Storefront API — first-party server | What the storefront sends for one shopper, whose address it names (`X-Shopper-Ip`): 50 requests/s per store per address, burst 100. Pages it renders are not limited. Needs `TRUST_PROXY_HOPS` on the storefront; without it no address is named (P0-WP8) |
| Attempts to pay or to order through the storefront | 1 a second per store per shopper's address, burst 60, on top of the others: loose enough for many shoppers behind one mobile network's address |
| Inbound webhooks | 50 requests/s per client, burst 200 (P4-WP6) |
| Cart mutations | 10 requests/s per cart, burst 20, whoever sends them; counted by the cart's token (P4-WP2) |
| Bulk jobs | 2 concurrent per store |

## 9. Versioning and deprecation

- The major version is in the path (`/v1`). Within a major version changes are additive only: new endpoints, new optional request fields, new response fields, new enumeration values.
- A breaking change means a new major version of that surface, running in parallel with the old one.
- Deprecated behavior is announced in the changelog for developers, and kept for at least 12 months (NFR-MAIN-03). A contract says it with `deprecated: { since, sunset, replacedBy }`; `defineRoute` refuses a shorter time. Every answer of the route then carries `Deprecation` (RFC 9745) and `Sunset` (RFC 8594), the OpenAPI document has `deprecated`, `x-deprecated-since`, `x-sunset` and `x-replaced-by`, and the usage of an API token marks the operations it still calls (P8-WP1).
- Contract tests compare the generated OpenAPI document with the previous release and fail on a breaking difference. A new value in a response enumeration, such as a new error `code`, is reported as a warning, not an error, so clients must accept values they do not know; a new response field is a warning too (`CONTRACT_DIFF_POLICY` in `tools/ci/src/policy.ts`).

## 10. Endpoint catalog

Paths are relative to the surface's base path. The phase is where each group first ships.

### 10.1 Auth API — `/auth/v1`

| Endpoints | Purpose | Phase |
| --- | --- | --- |
| `POST /signup` · `POST /verify-email` · `POST /verify-email/resend` | Registration and email verification | P1 |
| `POST /login` · `POST /logout` | Session lifecycle | P1 |
| `POST /password/forgot` · `POST /password/reset` | Password reset | P1 |
| `GET /sessions` · `DELETE /sessions/{id}` · `DELETE /sessions` | List and revoke sessions | P1 |
| `POST /invitations/preview` · `POST /invitations/accept` | Staff invitation acceptance; the token travels in the body, never in a URL, so it reaches no access log. Accepting needs a session for the invited address, or `account` (name and password) to create a verified account for it | P1 |
| `POST /mfa/enroll` · `POST /mfa/verify` · `POST /mfa/challenge` · `POST /mfa/recovery-codes` · `DELETE /mfa` | Multi-factor authentication (P7-WP5): the secret for the app, its first code (which gives the recovery codes), the code at sign-in, new recovery codes, and turning it off | P7 |
| `POST /passkeys/challenge` · `POST /passkeys/sign-in` · `POST /passkeys/options` · `POST /passkeys` · `DELETE /passkeys/{id}` | Passkeys (IDN-011, P8-WP7; security §5.1): a challenge, and the sign-in with its answer, which also finishes a sign-in that waits for a code; the options for a new one (step-up), adding it (at most 20) and removing it (step-up). `POST /reauthenticate` takes a passkey too | P8 |
| `POST /reauthenticate` | Proves who is there, for the actions that answer `reauthentication_required` | P7 |
| `GET /security` · `GET /sign-ins` · `DELETE /external-accounts/{id}` | How the account is protected, the last 100 sign-ins of 90 days, unlinking an external account | P7 |
| `GET /external` · `POST /external/start` · `POST /external/complete` | Sign-in at the external identity provider, where the platform has one | P7 |
| `GET, PATCH /preferences` · `POST /preferences/stop-tips` | The language of the admin and of emails, and whether onboarding emails come; stopping them with the token of an emailed link, without a session (P7-WP9) | P7 |
| `GET /plans` · `GET /themes` · `POST /funnel-steps` | For the platform's own site, without a session: the plans and themes on offer; counts a visit or an opened sign-up page and keeps nothing else (P7-WP9) | P7 |
| `POST /waitlist` | An address for the waiting list, while sign-up is by invitation: `POST /signup` then answers `403 forbidden` with the reason `by_invitation`. The answer is the same for an address that waits already (P7-WP10) | P7 |

### 10.2 Admin API — `/admin/v1`

Account level:

| Endpoints | Purpose | Phase |
| --- | --- | --- |
| `GET /me` | Current user, memberships, effective permissions, entitlements, feature flags, legal documents still to accept (`agreements`) | P1 |
| `POST /agreements` | Accepts legal documents, for oneself or for an organization one owns; `409` for a text that is no longer the current one (P7-WP6) | P7 |
| `GET /announcements` | What the platform announces now, in the language of `locale` or in English (P7-WP9) | P7 |
| `GET /organizations` · `GET, PATCH /organizations/{orgId}` · `GET /organizations/{orgId}/members` | Organizations | P1 |
| `GET /stores` · `POST /organizations/{orgId}/stores` | List my stores; create a store | P1 |

Store level — all under `/stores/{storeId}`:

| Endpoints | Purpose | Phase |
| --- | --- | --- |
| `GET, PATCH /` · `GET, PATCH /settings/{group}` | Store profile and settings groups (`general`, `checkout`, `customer-accounts`, `taxes`, `seo`, `tracking`). Each group is a versioned resource (§6.2). `general` (P1, `settings:read` / `settings:write`) also carries the store's name and time zone, changed with the group in one transaction; the store profile's `PATCH /` moves the group's version too. `customer-accounts` (P4-WP3) holds `enabled`; `taxes` (P4-WP4), `pricesIncludeTax` and `taxShipping`. The groups of a store share one version | P1–P6 |
| `GET /members` · `PATCH, DELETE /members/{userId}` · `GET, POST /invitations` · `POST /invitations/{id}/resend` · `DELETE /invitations/{id}` · `GET /roles` | Staff and roles (`staff:manage`); people join only through invitations | P1 |
| `POST /roles` · `PATCH, DELETE /roles/{id}` | A store's own roles (`staff:manage`, step-up; IDN-012, P8-WP7; §5). A name is unique in the store, case aside. `DELETE` answers `409` with `meta.reason` `role_in_use` while somebody has it | P8 |
| `GET, POST /saved-views` · `DELETE /saved-views/{id}` | Views of the products, orders and customers lists, for the whole team (P8-WP7): `store:read` and the reading permission of the list; at most 30 per list. One is deleted by the person who saved it, or with `store:manage` | P8 |
| `POST /media/uploads` · `POST /media/{id}/complete` · `GET /media` · `GET, PATCH, DELETE /media/{id}` | Media library (`media:read`, `media:write`). An upload slot answers `201` with a pre-signed `PUT`; completing answers `202` and inspection follows in the worker (system architecture §12). The list searches file name and alternative text (`q`), filters by `status` and sorts by `createdAt` or `filename`. Media is versioned (§6.2); `DELETE` of media in use answers `409` (`meta.reason` `in_use`, with the count) unless `confirm=true` | P2 |
| `GET, POST /products` · `GET, PATCH, DELETE /products/{id}` · `POST /products/{id}/duplicate` | Products with nested options, variants and media (`products:read`, `products:write`, `products:delete`). One versioned resource: a change to its options, variants or media is a `PATCH` with `If-Match`. `options` without `variants` regenerate the variants, keeping those that still fit; `variants` replace them (listed with `id`: kept, without: new, not listed: removed); `media` replaces the ordered list of ready images. A taken `handle` answers `409`; the plan's `products.max`, `403 plan_limit_exceeded`; more variants than the platform's limit (100 by default), `422 too_big`. The list sorts by `updatedAt` (default, newest first), `createdAt` or `title`, filters by `status`, `vendor`, `productType` and `tag`, and by `stock` since P2-WP6 (`in_stock`: some tracked variant has stock available over all locations; `out_of_stock`: it has tracked variants and none has), searches titles and SKUs (`q`), and expands `variants,media`. `ids` (P3-WP6) keeps only the products named, comma-separated, at most 100, so a picker can show the titles of what was chosen. Duplicating copies options, variants (without SKUs and barcodes) and media into a draft. Prices are `{ amount }` in minor units | P2 |
| `GET, POST /collections` · `GET, PATCH, DELETE /collections/{id}` · `GET, PUT /collections/{id}/products` · `GET /collections/rule-matches` | Collections (`collections:read`, `collections:write`, `collections:delete`). A collection is `manual` (the kind cannot change) or `automated`, with 1 to 60 rules matched `all` or `any`: `tag` (`equals`, `not_equals`), `title`, `vendor`, `productType` (text relations, case ignored), `price` and `stock` (`greater_than`, `less_than`, met by some variant; stock counts tracked variants across locations). Rules on a manual collection, or none on an automated one, answer `422`. Versioned (§6.2): `PUT /products` replaces a manual collection's ordered products (at most 5,000, each once; `409` on an automated one) and moves its version. The worker matches an automated collection after the change, and `membershipPending` is true until it has. `GET /products` lists the products in the collection's sort order. A taken `handle` answers `409`. The list sorts by `updatedAt` (default, newest first), `createdAt` or `title`, searches titles (`q`) and filters by `kind` and, since P3-WP6, by `ids` (as products). The product list filters by `collectionId`. `GET /rule-matches` (`collections:read`, P2-WP6) counts the products that `rules` (a JSON array, at most 8,192 characters) and `rulesMatch` match now, for the rule builder's live count; it saves nothing | P2 |
| `GET /locations` · `GET /inventory/levels` · `POST /inventory/adjustments` · `GET /inventory/movements` | Inventory (`inventory:read`, `inventory:write`). Levels list a location's (the default one without `locationId`) live variants in variant order, filtered by `productId` or `variantId`, each named by its `product` (`id`, `title`) and `variant` (`title`, `sku`) since P2-WP6, with `available`, the variant's tracking and policy, and `availableForSale`. An adjustment carries a `reason` and 1 to 100 changes at one location, each a `delta` or a counted `onHand`; all apply or none. Taking more than a "stop selling" variant has answers `409 insufficient_stock` (`meta.variantId`, `meta.available`); unknown, repeated or untracked variants answer `422` by field. Movements list the ledger newest first, filtered by location, product (removed variants included) or variant | P2 |
| `GET, POST /bulk-jobs` · `GET /bulk-jobs/{id}` · `POST /bulk-jobs/{id}/start` · `POST /bulk-jobs/{id}/cancel` | Imports and exports (§6.2; CAT-008, INV-006). The routes need `products:read`; each kind needs its own permission to create or cancel: `product_import` `products:write`, `product_export` `products:read`, `inventory_import` `inventory:write`, `inventory_export` `inventory:read`, `customer_import` `customers:write`, `customer_export` `customers:export`, `product_edit` `products:write` (P8-WP7: the same change to chosen products, or to all that a filter finds), `order_export` `orders:read` (with the order list's filters; P6-WP7), `store_export` every reading permission of the others (the store's whole archive as a ZIP of CSV files; DAT-002, P7-WP6), and a job of a kind the caller may not see answers `404`. An import takes a UTF-8 CSV file of at most 50 MiB and 50,000 rows, with `dryRun` to check every row, images included, and change nothing. A product import upserts by handle, and variants by SKU, then by option values; a product that would not change is not written. Images come by URL through the hardened fetcher (security §6.5), or as `med_…` identifiers of the library; an image already in the library, by checksum, is reused. A stock import sets on-hand quantities by variant ID or SKU, at the location named or the default one. A product or customer import also takes the export of Shopify or WooCommerce (`source`), columns mapped by hand (`columns`) and prices in toman (`amountsIn`); one of WooCommerce's products leaves a file of redirects from the old addresses as its `result` (DAT-001; P6-WP10). A product export takes the product list's filters; a stock export, a location or every location. The list is newest first; the format is in `apps/api/src/modules/bulk/README.md` | P2 |
| `GET /themes/catalog` · `GET, POST /themes` · `GET, PATCH, DELETE /themes/{id}` · `GET, PUT, PATCH /themes/{id}/settings` · `GET /themes/{id}/templates` · `GET, PUT, PATCH /themes/{id}/templates/{key}` · `POST /themes/{id}/publish` | Theme instances, settings, templates, publishing (`themes:read`, `themes:write`, `themes:publish`; P3-WP2). The catalog lists the themes the platform ships with their major versions; `POST /themes` installs one (the newest major unless `major` is given) as a draft with its default templates, within the plan's `themes.max_instances`, which counts the library and not working copies. Every store has a published theme from provisioning. An instance, its settings and each template are versioned (§6.2). Settings and template documents are validated against the theme's manifest and answer `422` with a path per problem (`settings.pageWidth`, `document.sections.hero.settings.alignment`, `document.order[3]`); rich text is sanitized. The published instance is never written directly: its first change creates its working copy (storefront §12.4) with the same settings, templates and versions, which every later read and write of its settings and templates goes to, and `hasUnpublishedChanges` is true until it is published. `PATCH` renames; `DELETE` removes a draft and answers `409` for the published instance. `POST /publish` publishes the working copy, or makes a draft the published instance and the previous one a draft, in one transaction, after validating every setting and template (`422` by path, as `templates.index.order[0]`); the published instance without changes answers `409`. `GET /themes/{id}/manifest` (P3-WP6) answers the manifest of the version the instance renders with, and the theme's text in the language `locale` asks for (the exact tag, then its language, then the theme's default), for an editor's forms: a label of the manifest is a dotted path into that text, or text itself; setting groups are named at `groups.<group>` and color schemes at `colorSchemes.<scheme>`. `DELETE /themes/{id}/templates/{key}` comes with alternate templates (P5, THM-010) | P3 |
| `GET, POST /publishable-keys` · `DELETE /publishable-keys/{id}` | Keys of headless storefronts (`settings:read`, `settings:write`; P3-WP3): a name, the key itself, which is no secret and stays readable, and the browser origins that may use it (none: any). At most 20 per store (`409` beyond). A key is never changed; a deleted one stops working at once | P3 |
| `POST /themes/{id}/duplicate` · `GET /themes/{id}/revisions` · `POST /themes/{id}/revisions/{revisionId}/restore` · `GET, POST /themes/{id}/preview-links` · `DELETE /themes/{id}/preview-links/{linkId}` · `POST /themes/{id}/preview-session` | Editor lifecycle. `preview-session` (P5-WP1, `themes:read`) answers a `token` for the `preview` parameter and when it expires; nothing is stored. The `PATCH` routes of settings and templates take `{ patch }`, a JSON Patch (RFC 6902) of at most 200 operations without `copy`, with `If-Match`; an operation that cannot be applied answers `422` at `patch[n]` | P5 |
| `GET /themes/{id}/changes` · `POST /themes/{id}/discard` · `POST /themes/{id}/presence` | Editor lifecycle, beside the row above (P5-WP4). `changes` answers what publishing would change and the `problems` that keep it from being published; for a draft, `replaces` names the theme whose place it would take. `discard` deletes the unpublished changes of the published theme (`409` with `nothing_to_discard` when there are none). `duplicate` takes a `name` and answers a draft with the unpublished changes included, within `themes.max_instances`. `restore` answers the instance with the revision as its unpublished changes. A preview link's `token` is answered only by the `POST` that makes it, which stores no idempotent answer; `expiresInDays` is 1 to 30. `presence` (`themes:read`) says that the caller has the theme open and answers the names of the `others`; it changes nothing that is stored and is not audited | P5 |
| `POST /themes/{id}/revisions` · `GET, POST /saved-sections` · `PATCH, DELETE /saved-sections/{id}` | A named version of a theme (THM-019), and sections to use again (THM-018; P5-WP11). Reading needs `themes:read`, the rest `themes:write`. `409` for a name that is taken and beyond the limits of 100 | P5 |
| `GET, POST /menus` · `GET, PUT, DELETE /menus/{id}` | Navigation menus (`content:read`, `content:write`; CNT-001, P3-WP6). A menu has a `title`, a `handle` (made from the title when omitted; a taken one answers `409` with the issue at `handle`) and nested `items`, each with a `title`, a `link` and its own `items`, at most three levels deep and 200 items in all (`422` `too_deep` or `too_many` at the item's path). A link is `{ type: 'url', url }` (a store path, or an `http`, `https`, `mailto` or `tel` address), `home`, `search`, `collections`, or `product`, `collection`, `page` or `blog` with an `id`. A store has at most 50 menus (`409` beyond); `main-menu` ("Main menu": Home, Catalog) and `footer` ("Footer menu": Search) are created at provisioning. Versioned (§6.2): `PUT` replaces the title, handle and every item, which get new identifiers. The list sorts by title and carries each menu's `itemCount` | P3 |
| `GET, POST /customers` · `GET, PATCH /customers/{id}` · `POST /customers/{id}/addresses` · `PATCH, DELETE /customers/{id}/addresses/{addressId}` | Customers (P4-WP3), searched by part of the name, email or phone. A customer carries its addresses, which are not part of its version. A changed email or `disabled: true` ends every session of the customer | P4 |
| `GET /orders` · `GET, PATCH /orders/{id}` · `POST /orders/{id}/cancel` · `POST /orders/{id}/archive` · `POST /orders/{id}/unarchive` · `POST /orders/{id}/mark-paid` · `GET, POST /orders/{id}/events` | Orders (P4-WP8): `PATCH` changes tags only; an order lists the `actions` it allows now, any other answers `409`; `events` is the timeline, and posting to it adds a note | P4 |
| `POST /orders/{id}/fulfillments` · `PATCH /orders/{id}/fulfillments/{fulfillmentId}` | Fulfillment (`orders:fulfill`; P4-WP9): lines with quantities and optional tracking; `PATCH` changes the tracking. Both answer the order, which lists its `fulfillments` | P4 |
| `POST /orders/{id}/refunds/calculate` · `POST /orders/{id}/refunds` | Refund preview and execution (`orders:refund`; P4-WP9). The preview answers what units and shipping come to, the `maximum`, and what the payment's `provider` can give back. A refund names its `method` and answers the order, which lists its `refunds`: a `manual` one is `succeeded` at once, one of the `provider` is `pending` until the worker has the provider's answer. `409` while another is pending (`meta.reason` `refund_pending`) or when the provider cannot; `422` `above_maximum` or `whole_only` at `amount` | P4 |
| `POST /orders/{id}/disputes` · `PATCH /orders/{id}/disputes/{disputeId}` | Disputes that staff record (`orders:write`; PAY-010, P8-WP7): `409` with `meta.reason` `not_paid`, `dispute_limit` or, for one a provider reports, `provider_dispute`. The order has its `risk` and `disputes` | P8 |
| `GET, POST /discounts` · `GET, PATCH, DELETE /discounts/{id}` | Discounts (`discounts:read`, `discounts:write`; commerce flows §9). Without a `code` a discount is `automatic`. Since P6-WP2 with `buyXGetY`, `priority`, `combinesWith` and `eligibility` (`everyone`, `segments`, `customers`) | P4 |
| `GET, POST /discounts/{id}/code-batches` · `DELETE /discounts/{id}/code-batches/{batchId}` · `GET /discounts/{id}/code-batches/{batchId}/codes` | Batches of codes that work once, of a discount with `uniqueCodes` (`discounts:read`, `discounts:write`; DSC-007, P8-WP7; commerce flows §9): at most 5,000 in a batch and 100,000 of a discount. Withdrawing a batch leaves the codes that were used | P8 |
| `GET /discount-report?from=&to=` | What each discount did in a period of whole days in the store's time zone, at most 366 (`discounts:read`; DSC-006, P6-WP2): orders, what it took off, their revenue | P6 |
| `GET, POST /shipping/zones` · `GET, PATCH, DELETE /shipping/zones/{id}` · `GET, POST /shipping/zones/{id}/rates` · `PATCH, DELETE /shipping/rates/{id}` | Shipping (`settings:read`, `settings:write`; FUL-001, P4-WP4). A zone has a `name` and `countries`, each with `regionCodes` (none: the whole country), and is answered with its `rates`; `PATCH` replaces the list of countries. A country in another zone answers `409` with the issue `taken` at `countries[i].countryCode`. A rate is `flat`, `price_based` or `weight_based`, with a `price` in the store's currency and, unless flat, `minValue` (included) and `maxValue` (excluded) in minor units or grams; a `maxValue` not above the minimum answers `422` `below_minimum`. At most 50 zones and 50 rates per zone (`409` beyond) | P4 |
| `GET, POST /taxes/rates` · `PATCH, DELETE /taxes/rates/{id}` | Tax rates (`settings:read`, `settings:write`; TAX-002, P4-WP4): `countryCode`, `regionCode` (empty: the whole country), `name` and `rate`, a decimal fraction as a string (`"0.19"`). A name taken in the same place answers `409` with the issue `taken` at `name`. At most 500 per store. Whether prices include tax is `settings/taxes` | P4 |
| `GET, POST /payments/providers` · `GET, PATCH, DELETE /payments/providers/{id}` | Payment methods (`payments:manage`; PAY-001, PAY-003, PAY-006, PAY-007; P4-WP6). `provider` is `zarinpal` or `zibal` (with `mode`, `test` or `live`, and `credentials.merchantId`), `cash_on_delivery` or `bank_transfer` (with `instructions`). Credentials are write-only: an answer has `credentialsHint`, the last four characters. One per provider and mode (`409` beyond). Turning on one account of a gateway turns off its other; a gateway that does not take the store's currency answers `422` `unsupported_currency` at `enabled`. One that shoppers have paid with cannot be deleted (`409`) | P4 |
| `GET /payments/mode` | Whether the store takes real money (`store:read`; PAY-006, P4-WP11): `test` while a payment method that is on is in test mode, `live` while every one that is on is live, `null` while none is on | P4 |
| `GET /policies` · `GET, PUT /policies/{type}` · `GET /policies/{type}/template` | Policies (`content:read`, `content:write`; CNT-005, P4-WP11): `refund`, `privacy`, `terms`, `shipping`. One nobody has saved is answered empty at version 1, so the first `PUT` sends that version. `bodyHtml` is sanitized rich text of at most 100,000 characters; a policy without any text is not shown (`isWritten` is `false`). The template is a text to begin with in the store's language, or English, with the business's details from the general settings and square brackets around what is missing; nothing is saved | P4 |
| `GET /notifications/templates` · `GET /notifications/templates/{type}/preview` · `POST /notifications/templates/{type}/test` | The store's emails (P4-WP10): which there are, each with a made-up order, and one sent to the caller's own address, 20 per store and hour (`settings:read`, `settings:write`) | P4 |
| `GET /notifications/messages` · `GET, PUT /notifications/preferences` | The email log, newest first, by `status` and `type`; what the caller is told about (`orders:read`). The sender's name is `GET, PATCH /settings/notifications` | P4 |
| `GET /usage` | How much of its plan the store uses (`store:read`; P7-WP1, BIL-006): a meter each for `products.max`, `storage.max_bytes` (uploads under way included), `staff.max` (open invitations included), `themes.max_instances` and `stores.max`, with `used`, `limit` (`null` is unlimited) and `level`: `near` from 80%, `reached`, `over` after a downgrade | P7 |
| `GET /billing` · `POST /billing/plan/preview` · `POST /billing/plan` · `POST /billing/cancel` · `POST /billing/resume` | The store's subscription and the plans it can have (`billing:manage`; P7-WP2, BIL-002, BIL-003). Choosing a plan makes an invoice (`openInvoice`), which starts, upgrades or lengthens the subscription once it is paid; a cheaper plan, or a month after a year, waits for the end of the period. A choice replaces one that is not paid; 409 with `reason: payment_under_way` while the bank takes a payment for it |
| `GET`, `PATCH /billing/details` | Whom invoices are made out to, for every store of the organization; versioned |
| `GET /billing/invoices` · `GET /billing/invoices/{invoiceId}/document` | The store's invoices, the newest first, and one as a PDF file: the receipt once it is paid; `locale` is its language |
| `POST /billing/invoices/{invoiceId}/payment` · `…/payment/confirm` | Answers the bank's page to send the browser to; then what became of the payment (`paid`, `pending`, `failed`), which it asks the gateway. Both open their own transactions and are safe to call again |
| `GET /launch-readiness` | Whether the store can sell (`store:read`; P4-WP11): `isReady`, and `checks` with `products` (one is active), `payments` (a method is on that takes the store's currency, in test or live mode), `shipping` (a zone holds the store's country, or a region of it, and has an active rate) and `policies` (all four have text), each `passed` or not. Since P5-WP9 also `suggestions` (`theme`, `domain`), which launching does not need, whether the caller's email is verified, and `launchedAt` | P4 |
| `POST /close` · `POST /reopen` | Closes the store with its handle as `confirmation`, and reopens it within 30 days (`store:close`; TEN-009, P7-WP3). Closing answers `409` while the bank takes a payment for the plan. Reopening answers `403 plan_limit_exceeded` when the organization has as many stores as its plan allows. A store tells `suspendedBy` and, once closed, `deletesAt` | P7 |
| `POST /launch` | Launches the store (`store:manage`; P5-WP9): 409 with an issue for each check that does not pass, and for an unverified email address of the caller. Records `launchedAt` and turns the storefront's password off; again, it changes nothing | P5 |
| `GET, PATCH /settings/storefront` | Online store → Preferences (P5-WP9): the home page's title and description, and the storefront's password, which is written only: the answer says `hasPassword` | P5 |
| `GET, POST, DELETE /sample-data` | Sample products and collections (`products:read`, `products:write`, `products:delete`; P5-WP9), in the store's currency; removing takes exactly those that are left | P5 |
| `GET, POST /pages` · `GET, PATCH, DELETE /pages/{id}` · the same for `/blogs` and `/blogs/{id}/articles` | Pages, blogs and articles (`content:read`, `content:write`; P5-WP6), changed at the version read. `published` shows or hides now, `publishedAt` at a moment; `templateSuffix` names an alternate template, on products and collections too | P5 |
| `GET, POST /redirects` · `DELETE /redirects/{id}` · `POST /redirects/import` | Redirects (P5-WP6). The import takes a CSV of two columns, at most 5,000 rows, replaces what an old address had, and names the rows it left out by line | P5 |
| `POST /themes/{id}/templates` · `DELETE /themes/{id}/templates/{key}` | Alternate templates (THM-010): made as a copy, deleted at the version read; a type's usual template cannot be deleted | P5 |
| `GET, POST /domains` · `GET, DELETE /domains/{id}` · `POST /domains/{id}/verify` · `POST /domains/{id}/primary` | Domains (`domains:manage`; P5-WP7; infrastructure §5). A domain comes with the DNS records to create and, while something is missing, a `problem`. `verify` answers 202: the worker looks within moments. `primary` needs ownership and a certificate. Adding one needs the entitlement `domains.custom` | P5 |
| `GET /analytics/overview?from=&to=` · `GET /analytics/reports/{report}?from=&to=` | Analytics (`analytics:read`; ANL-001, ANL-002; P6-WP4) for whole days in the store's time zone, at most 366. The overview compares sales, orders, average order value, sessions and conversion with as many days before, and has both by day, the funnel, and the top products and sources. A report is a table of typed `columns` and `rows`, at most 5,000 (`isTruncated`), and needs the entitlement `analytics.reports` (`403` `plan_limit_exceeded`) | P6 |
| `GET, PATCH /settings/tracking` | When visitors are asked for consent, and the identifiers of pixels (`settings:read`, `settings:write`; SFR-011, SFR-012; P6-WP5). Only the shape each service gives its identifiers is taken | P6 |
| `GET /product-feeds` · `PUT /product-feeds/{channel}` | The product feeds for `google` and `meta` (`settings:read`, `settings:write`; MKT-002; P6-WP5): on or off, the address to give to the channel, when it was made, how many items it has and how many were left out | P6 |
| `POST /customers/{id}/actions/export-data` · `/actions/erase` | Everything the store holds about a customer, by section, as JSON (`customers:export`), and the erasure of it (`customers:erase`, `stepUp`; CUS-006, P7-WP6): `409` with `reason` `open_orders` or `payment_in_progress` while something is under way |
| `GET, POST /customers/{id}/events` | The customer's timeline, newest first, and a note of staff (`customers:read`, `customers:write`; CUS-004, P6-WP1). The list of customers filters by `state`, `marketing`, `tag` and `segmentId`; a search also finds a phone by its digits, however it is written | P6 |
| `GET, POST /segments` · `GET, PATCH, DELETE /segments/{id}` · `GET /segments/matches` | Segments (`customers:read`, `customers:write`; CUS-004, P6-WP1): `match` (`all`, `any`) and 1 to 10 `conditions` on `totalSpent`, `ordersCount`, `lastOrder`, `joined`, `location` (`IR` or `IR-23`), `tag`, `marketing` and `account`. `matches` counts the customers of conditions not saved yet. A taken name answers `409` | P6 |
| `GET, POST /metafield-definitions` · `PATCH, DELETE /metafield-definitions/{id}` | The fields the store added to its records (`store:read`, `settings:write`; CAT-010, P6-WP8). `GET` takes `ownerType`. The kind of record, the key and the type cannot change; deleting a field deletes its values |
| `GET, PATCH /products/{id}/metafields` · the same under `/variants/{id}`, `/collections/{id}`, `/customers/{id}` and `/orders/{id}` | Every field of that kind of record with the record's value or `null`, with the permissions of the record (P6-WP8). `PATCH` takes `values` by key, `null` to clear one, all or none; a refused value is an issue at `values.<key>` |
| `GET /reviews?status=&rating=&productId=` · `PATCH, DELETE /reviews/{id}` | What shoppers wrote and what of it is shown (`products:read`, `products:write`; CAT-011, P6-WP8). `suspicions` says why one waits where the store shows others at once |
| `GET, PATCH /settings/reviews` | Whether and when shoppers are asked, and what waits for staff (`settings:read`, `settings:write`; P6-WP8) |
| `GET /abandoned-checkouts?status=` | Checkouts that were left, their recovery email and the order they became (`orders:read`; commerce flows §3.1, P6-WP3). Whether, when and with which code shoppers are reminded is `recovery` of `/settings/checkout` | P6 |
| `GET, PUT, DELETE /notifications/templates/{type}/locales/{locale}` · `POST …/preview` | An email in the store's own words (`settings:read`, `settings:write`; NTF-002, P6-WP6): the subject, title and body with the `variables` it may use, `isCustomized`, and a `version` for `If-Match`. An unknown variable answers `422` `unknown_variable`; `DELETE` brings the default back. `PATCH /settings/notifications` also has the emails' logo, color and footer | P6 |
| `GET, PUT, DELETE /sender-address` · `POST /sender-address/actions/check` | The store's own address of emails (`settings:read`, `settings:write`; NTF-003, P7-WP8): `PUT` with an `address` answers with the TXT `record` to create and, while the domain has none, a DMARC record that is advised. The worker looks for it by itself; `check` asks for a look now. `status` is `pending`, `verified` or `failed`, with the `problem` found |
| `GET, POST /draft-orders` · `GET, PUT, DELETE /draft-orders/{id}` · `POST /draft-orders/{id}/send` · `POST /draft-orders/{id}/complete` | Draft orders (`orders:read`, `orders:write`; ORD-008, P6-WP7, commerce flows §4.3). `PUT` replaces the whole of it at a version. Lines name a `variantId` or a `title` of the merchant's own, with a `price` of their own where it is set. `paymentUrl` is where the customer pays | P6 |
| `POST /orders/{id}/capture` · `POST /orders/{id}/void` | Take or give up a held payment (`orders:write`; PAY-009, P6-WP7): the answer has `paymentAction` until the provider has done it. `captureMode` of `/settings/checkout` says when payments are taken | P6 |
| `POST /orders/{id}/documents/{invoice\|packing_slip}` · `GET, PATCH /settings/invoices` | The PDF of an order, in base64 (`orders:read`; ORD-006, P6-WP7), and how invoices are numbered and what is printed on them (`settings:read`, `settings:write`) | P6 |
| `GET, POST /shipping/delivery-options` · `PATCH, DELETE /shipping/delivery-options/{id}` | Places of pickup and areas of local delivery (`settings:read`, `settings:write`; FUL-004, P6-WP7), at most 50 per store | P6 |
| `GET /billing/subscription` · `POST /billing/subscription` · `GET /billing/invoices` · `POST /billing/portal-session` | Plan and billing | P7 |
| `GET /audit-log?actorId=&area=&occurredFrom=&occurredBefore=` | The audit log of the store and its organization, newest first (`audit:read`; IDN-008, P7-WP5). `area` is the part of `action` before the dot. A bulk job `audit_export` takes the same filters | P7 |
| `POST /exports/store-data` · `POST /customers/{id}/erase` · `POST /close` | Compliance and lifecycle | P7 |
| `GET, POST /api-tokens` · `PATCH, DELETE /api-tokens/{id}` · `POST /api-tokens/{id}/rotate` · `GET /api-tokens/{id}/usage` | A store's API tokens (`apps:manage`; API-004, P8-WP1), at most 25 in use. Making, changing and rotating one ask for a fresh proof; the secret is in the answer once. `rotate` takes how many hours the secret before goes on working (0 to 168; 24 unless given). `usage` counts requests by day and operation, up to 90 days back, and marks deprecated operations | P8 |
| `GET, POST /webhooks` · `PATCH, DELETE /webhooks/{id}` · `POST /webhooks/{id}/rotate-secret` · `POST /webhooks/{id}/test` · `GET /webhooks/{id}/deliveries?status=` · `GET /webhooks/{id}/deliveries/{id}` · `POST /webhooks/{id}/deliveries/{id}/replay` | A store's webhooks (`apps:manage`, by a person; API-005, P8-WP2), at most 20, and their delivery log of 30 days. Creating, changing and a new secret ask for a fresh proof; the secret is in the answer once. Nobody has events sent, or reads a delivery's payload, whose data they may not read | P8 |
| `GET /app-installations` · `DELETE /app-installations/{id}` · `POST /app-installations/{id}/session-token` | The apps of a store (API-006, P8-WP3): everybody who works there sees them (`store:read`), `apps:manage` uninstalls. A session token for an app's page goes to people who may do all that the app may | P8 |
| `GET, POST /app-authorizations` | What an app asks for, and agreeing to it (`apps:manage`, by a person with a fresh proof). Answers where the browser goes next | P8 |
| `GET, PUT /organizations/{orgId}/partner` · `GET, POST /organizations/{orgId}/apps` · `PATCH, DELETE /organizations/{orgId}/apps/{id}` · `POST /organizations/{orgId}/apps/{id}/rotate-secret` | Outside every store, for owners and admins of an organization: its partner profile and the apps it makes, at most 50. The client secret is in the answer once | P8 |
| `POST /themes/{id}/update` | The next major version of an installed theme, with the store's settings and templates migrated, as a draft beside it (`themes:write`; THM-015) | P8 |
| `POST /theme-submissions` · `GET /organizations/{orgId}/theme-submissions` | A partner sends a theme's source for review, from a development store and also with its API token (`themes:write`; THM-016, ADR-028); `422` names each problem by file and line. The organization's owners and admins read what became of each | P8 |
| `PUT /app-installations/{id}/extensions` | Which embeds and pixels of an app are on (`apps:manage`, people only; P8-WP6, ADR-030) | P8 |
| `GET /marketplace/apps` · `GET /marketplace/apps/{appId}` | The listed apps, by words and category, and one with its permissions and the address where its installation begins (`store:read`, people only; API-009, ADR-029) | P8 |
| `GET /organizations/{orgId}/app-submissions` · `POST` · `DELETE /organizations/{orgId}/apps/{appId}/listing` | A partner sends an app for the marketplace, reads what became of it, and takes it back | P8 |

### 10.3 Storefront API — `/storefront/v1`

| Endpoints | Purpose | Phase |
| --- | --- | --- |
| `GET /store` | Public store profile: name, locale, currency, status, published theme reference, the `policies` that have text (P4-WP11), and `tracking`: when visitors are asked and the store's pixels (P6-WP5) | P3 |
| `GET /theme` · `GET /theme/templates/{key}` | Published theme settings and templates; draft versions with a preview token. Each answer lists, in `images`, the store's library images its image settings name, so a storefront can render them without asking again (P3-WP4) | P3 |
| `GET /menus/{handle}` | A menu by handle or identifier, with every item's `href` resolved (P3-WP6): `/`, `/search`, `/collections`, the product's or collection's path, or the address. An item whose product or collection shoppers cannot see is left out with its children, and so are page and blog links until P5. Tagged with the menu and each product and collection linked | P3 |
| `GET /products` · `GET /products/{handle}` · `GET /products/{handle}/recommendations` | Catalog — active products only. The list sorts by `createdAt` (default, newest first) or `title`, or answers exactly `ids` in their order. `price` is the lowest of the variants. A list also says what a card needs to offer a choice: `secondImage`, `options`, and `variants` with their options and whether they can be bought (none for a product with more than 100). Recommendations: the products that share most published collections, then the type, then the vendor (at most 12) | P3 |
| `GET /collections` · `GET /collections/{handle}` · `GET /collections/{handle}/products` | Published collections. Products come in the collection's own order or by `title`, `price` or `createdAt`; filters `available`, `vendor`, `productType`, `tag`, `option` (repeatable: any of the values) and `price[gte]` … `price[lt]`; `facets=true` adds the counts, each without its own filter. An `option` filter is `Name:Value`, with `\` and `:` in the name escaped by `\` (`optionFilterValue` in the contracts); values of one option match any, different options all, names case aside (P3-WP7). The facets' `options` give each option by name with its values, the one whose values count most first. While the search engine is down, filters answer `503` and `facets` is `null` | P3 |
| `GET /search` | Search (P3-WP7): `q` (1 to 200 characters, typo-tolerant), the filters and `facets` of collection products, `sort` (relevance without one), pages of `limit` with an offset `cursor` bound to the words, sort and filters. `total` is the engine's estimate, and pages stop at 1,000 results (`SEARCH_RESULTS_MAX`). The engine's identifiers are read back from the catalog, so a product hidden since it was indexed is never shown. `503` while the engine is down. `private, max-age=30`, tagged with the products shown | P3 |
| `GET /search/suggest` | Predictive search (P3-WP7): `q` and `limit` (1 to 10, default 4) give up to `limit` products, from the engine, and published collections whose titles hold every word, from the database. `503` while the engine is down. `private, max-age=30`, tagged with the products and collections | P3 |
| `GET /sitemap` · `GET /sitemap/{resource}` | Sitemaps (P3-WP8): how many products and collections shoppers can see, and a page (`page`, 1 to 10,000) of 5,000 handles of either (`SITEMAP_PAGE_SIZE`), ordered by identifier, each with `updatedAt`. Another `resource` answers `404`. `private, max-age=30` | P3 |
| `GET /pages/{handle}` · `GET /blogs` · `GET /blogs/{handle}` · `GET /blogs/{handle}/articles` · `GET /blogs/{handle}/articles/{articleHandle}` · `GET /redirects/resolve?path=` | Published content (P5-WP6), by handle or identifier; articles newest first, optionally of one `tag`. `resolve` answers where an address leads, or `null`, tagged so that the storefront can keep the answer | P5 |
| `GET, PUT /email-preferences/{token}` | What the reader of a marketing email is sent (MKT-003, P6-WP1): the token of the email's link is the proof. Answers the address shortened, and `marketing`. Never cached | P6 |
| `GET /policies/{type}` | A policy's text; `404` while it has none (P4-WP11). Tagged with the store only | P4 |
| `POST /carts` · `GET, PATCH /carts/{id}` · `POST /carts/{id}/lines` · `PATCH, DELETE /carts/{id}/lines/{lineId}` | Cart (P4-WP2). Creating one answers its token, once; every other route needs it in `X-Cart-Token`. A missing or wrong token, an expired cart and another store's cart all answer the same 404. Every answer is the whole cart with totals, each line's availability and notices, `no-store`. Changes take no `If-Match`: they apply one after the other to the cart's current state | P4 |
| `POST /carts/claim` | Makes a cart the signed-in customer's and merges the one they left on another device (commerce flows §3). Answers the cart with a new token | P4 |
| `POST /carts/{id}/discount-codes` · `DELETE /carts/{id}/discount-codes/{code}` | Apply a discount code in the place of the cart's own, or remove it; both answer the cart. The reasons of a 422 `discount_not_applicable`: [commerce flows §9](06-commerce-flows.md#9-discounts) | P4 |
| `GET /carts/{id}/shipping-rates` · `PUT /carts/{id}/shipping-rate` · `GET /carts/{id}/payment-methods` | Checkout options (P4-WP7): the rates for the cart's address, one of them chosen by its code, and the methods a shopper can use now, each `redirect` or `manual`. `required` is false for a cart with nothing to pay | P4 |
| `POST /carts/{id}/payment-sessions` · `POST /carts/{id}/complete` | Payment and order creation (P4-WP7). A payment locks the cart and answers where the shopper pays; `returnUrl` must be on the store's own domain, or on an origin that the publishable key is limited to (P8-WP6). `complete` takes either `paymentSessionId`, with the return address's query as `returnQuery`, or a manual method, and answers `completed` with the order's name and token, or `pending`. Idempotent by the cart: however often and at the same time it is called, there is one order. `402 payment_failed` opens the cart again | P4 |
| `GET /orders/{orderToken}` | Order status page data (P4-WP7), by an unguessable token; `no-store`, and `404` on any store but the order's | P4 |
| `POST /customers/auth/code` · `POST /customers/auth/verify` · `POST /customers/auth/logout` | Shopper sign-in (security §5.2). Asking for a code always answers `202`; every refusal of a code is the same `422 invalid_code`; `403` while the store offers no accounts | P4 |
| `GET, PATCH /customers/me` · `GET /customers/me/orders` · `GET, POST /customers/me/addresses` · `PATCH, DELETE /customers/me/addresses/{id}` | Shopper account, with `X-Customer-Token`; `401` on any store but the session's. `/me/orders` lists each order with the token of its page | P4 |
| `GET /products/{handle}/reviews` | A product's published reviews, the newest first, with its rating (CAT-011). Lists of products and a product carry `rating`; a product, its variants and a collection carry `metafields`: those the merchant shows (CAT-010) | P6 |
| `GET /orders/{token}/reviews` · `PUT /orders/{token}/reviews/{productId}` | What of an order can be reviewed, and a review of it, which a later one replaces. Limited per shopper and per store (security §5.2) | P6 |
| `POST /forms/contact` · `POST /forms/newsletter` | The contact form, whose message the worker emails to the merchant, and the newsletter, which records consent on the store's customer (P5-WP6). Both answer 202 with an empty body whatever is known about the address, and are limited per shopper and per store (security §5.2) | P5 |
| `POST /password` | The password of a store that is not open yet (P5-WP9): answers the access key the storefront keeps in the visitor's browser, 403 for a wrong one, 429 after too many. `GET /store` says `isPasswordProtected`; only the platform's storefront is told the key | P5 |
| `POST /events` | What a visitor did (ANL-003; P6-WP4): always `204`, whether it was counted or not. Only for a visitor who may be measured. `add_to_cart` and `checkout_started` count only within a visit that a page view began | P6 |
| `POST /consent` | What a visitor chose about being measured (SFR-011; P6-WP5), kept as proof; without `analytics` the visit under way ends at once | P6 |
| `GET /product-feeds/{channel}` | Where the feed's file can be read, for ten minutes; `404` while the feed is off (MKT-002; P6-WP5) | P6 |

An image (`StorefrontImage`) carries its intrinsic size, its alt text, its focal point, the resized versions for a `srcset`, and `placeholder`: its color on average as `#rrggbb`, or `null` when unknown or for an image transparent anywhere (P3.8.4).

Where a path takes a `{handle}`, it takes the resource's identifier too. What shoppers cannot see answers `404`, as if it did not exist.

**Caching.** Every `GET` sends a weak `ETag`, answers a matching `If-None-Match` with `304`, and names what it shows in `X-Cache-Tags` (storefront §8), comma-separated: the storefront keeps the answer under those tags. `Cache-Control` says how long without asking: `private, no-cache` where a tag covers every change; `private, max-age=30` for lists that a new product or collection would join and for filtered or faceted views; `private, no-store` for drafts. `private`, because the store comes from a header that shared caches do not know. Errors are `no-store`.

### 10.4 Platform API and inbound webhooks

| Endpoints | Purpose | Phase |
| --- | --- | --- |
| `POST /platform/v1/session` · `/session/code` · `/session/external/start` · `/session/external/complete` · `GET` · `DELETE /session` | Signing in to the console in two steps, by password or single sign-on; who is signed in; signing out | P7 |
| `GET /platform/v1/organizations` · `/stores` · `/users`, each with `/{id}` | Search and detail, for every role | P7 |
| `POST /platform/v1/stores/{storeId}/actions/{suspend,reinstate,close,extend-trial}` · `PUT /stores/{storeId}/overrides/{key}` · `POST …/overrides/{key}/remove` · `POST /organizations/{orgId}/credits` · `POST /users/{userId}/actions/reset-mfa` | What staff do to a store, an organization or an account; every body carries `reason` | P7 |
| `GET` · `POST /platform/v1/impersonations` · `POST /impersonations/{id}/end` | Visits to a store's admin. The admin exchanges the code of the address for a session with `POST /auth/v1/support-session` | P7 |
| `GET` · `POST /platform/v1/abuse-reports` · `GET /abuse-reports/{id}` · `POST …/actions/{take,resolve}` | The abuse queue | P7 |
| `GET /platform/v1/theme-submissions` · `GET /theme-submissions/{id}` · `POST …/actions/{take,decide}` | Partner themes to review, with their source and what changed since the version accepted last | P8 |
| `GET /platform/v1/app-submissions` · `GET /app-submissions/{id}` · `POST …/actions/{take,decide,take-down}` | Partner apps to review, beside their listing; accepting lists at once, `take-down` can also stop the app in every store | P8 |
| `GET` · `POST /platform/v1/announcements` · `POST /announcements/{id}/end` | Announcements to everybody who runs a store | P7 |
| `GET /platform/v1/waitlist` · `POST /waitlist/invitations` | Who waits, the longest first; invites the next so many, or one address | P7 |
| `/platform/v1/plans` · `/flags` · `/themes` · `GET /staff` · `/audit-log` · `/metrics` | Plans, feature flags and the theme catalog; who is staff; the platform's audit log; the figures by day | P7 |
| `POST /webhooks/payments/{provider}/{storeId}/{paymentProviderId}` | Payment provider notifications (P4-WP6). The store is in the address because row-level security needs it before anything can be read; the payment method must be that store's and that provider's (`404` otherwise). The raw body is kept and its signature checked (`401`); a repeated event answers `202` like the first | P4 |
| `POST /webhooks/billing/{provider}` · `/webhooks/domains/{provider}` | Subscription and domain notifications. Email has no webhook: returned email is read from a mailbox (ADR-022) | P7 |
| `GET /healthz` · `GET /readyz` · `GET /version` | Liveness; readiness (`503` when the database is down or the process is draining; Valkey down only degrades it, because the API keeps serving without it, system architecture §15); version and Git commit | P0 |

## 11. Events and outbound webhooks

### 11.1 Event envelope

Domain events are the internal integration mechanism from P1 and are the bodies of outbound webhooks since P8-WP2 (§11.3). They are versioned contracts in `packages/contracts/src/events`:

- `defineEvent({ type, version, aggregate, data })` declares one version of one type, with the Zod schema of its `data`.
- `eventEnvelopeSchema(definition)` gives the schema of its envelope.
- `EVENT_CATALOG` lists every definition.

A new version of an event is a new definition, and consumers name the versions they understand.

```json
{
  "id": "evt_01jd2m4q7r8s9t0v1w2x3y4z5a",
  "type": "order.placed",
  "version": 1,
  "storeId": "store_01jcz7k2n4p6q8r0s2t4v6w8xy",
  "occurredAt": "2026-11-15T10:24:31.123Z",
  "actor": { "type": "shopper", "id": "cus_01jd2m3n5p7q9r1s3t5v7w9xyz" },
  "data": { "orderId": "ord_01jd2m4p6q8r0s2t4v6w8x0yza", "number": 1042, "total": { "amount": 12900, "currency": "USD" } }
}
```

Names are `<aggregate>.<past-tense verb>`. Payloads carry identifiers (TypeIDs) and the few fields consumers almost always need; consumers fetch the rest. The actor's `type` is `user`, `staff`, `app`, `system` or `shopper`, and its `id` is a TypeID, or `null` for the system. `storeId` is `null` for an account-level event. The envelope is built from the outbox row and checked against the contract when an event is recorded and again when it is delivered (system architecture §10.1).

Defined so far: `store.created` v1 (`storeId`, `organizationId`, `handle`) and `store.status_changed` v1 (`storeId`, `from`, `to`), both with the system as actor; `store.updated` v1 (`storeId`), when the store's name, time zone or language changed, in its profile or its general settings, with the merchant who acted as actor (P3-WP9); `product.created` v1 and `product.updated` v1 (`productId`, `handle`, `status`) and `product.deleted` v1 (`productId`, `handle`), with the merchant who acted as actor. `product.updated` also follows an image deleted from the library that the product showed. `inventory.level_changed` v1 (`variantId`, `locationId`, `onHand`, `available`), aggregate the variant, with whoever changed the stock as actor; one per level that changed. `collection.created` v1, `collection.updated` v1 and `collection.deleted` v1 (`collectionId`, `handle`, `kind`), with the merchant who acted as actor, or the system when the worker's matching changed an automated collection's products or a deleted product left a collection; `collection.updated` also follows an operator's rebuild. `menu.created` v1, `menu.updated` v1 and `menu.deleted` v1 (`menuId`, `handle`), aggregate the menu, with the merchant who acted as actor, or the system for the menus created at provisioning (P3-WP6). `policy.updated` v1 (`policyId`, `policyType`), aggregate the policy, whenever one is saved, also when it is emptied (P4-WP11).

### 11.2 Event catalog (v1)

| Event | Emitted when | Internal consumers |
| --- | --- | --- |
| `user.registered` | A merchant account is created | Onboarding emails (P7), platform metrics |
| `store.created` · `store.status_changed` · `store.updated` | Store provisioned; lifecycle transition; name, time zone or language changed (since P3-WP9) | Provisioning steps, storefront cache, billing |
| `subscription.changed` | A store has another plan, or its subscription another state (`storeId`, `plan`, `status`; since P7-WP2) | Storefront cache |
| `domain.verified` · `domain.removed` · `domain.primary_changed` | A store's own domains (P5-WP7) | Storefront cache and host map |
| `page.created` · `page.updated` · `page.deleted` · `blog.changed` · `article.changed` · `redirects.changed` | Content (P5-WP6) | Storefront cache |
| `contact_form.submitted` | A shopper's message (P5-WP6); its text stays in the store's data | Notifications |
| `product.created` · `product.updated` · `product.deleted` | Catalog changes | Search indexer, automated collections, storefront cache |
| `collection.created` · `collection.updated` · `collection.deleted` | Collection or membership changes | Search indexer, storefront cache |
| `inventory.level_changed` | Any change to on-hand, committed or reserved stock | Search indexer, automated collections, storefront cache |
| `inventory.stock_low` | Variants fell to their threshold since the last morning (P6-WP8); once per fall | Notifications |
| `metafields.changed` · `metafield_definition.changed` | Custom data of a record, or a field itself (P6-WP8) | Storefront cache |
| `review.changed` · `review.requested` | What shoppers see of a product's reviews; an order is due to be asked about (P6-WP8) | Storefront cache; notifications |
| `theme.published` | A theme instance is published (since P3-WP2; data: the instance, its theme and major, and the instance published before when a draft replaced it) | Storefront cache, CDN purge |
| `menu.created` · `menu.updated` · `menu.deleted` · `page.updated` · `page.deleted` | Content changes (menus since P3-WP6) | Storefront cache |
| `policy.updated` | A policy is written, changed or emptied (P4-WP11) | Storefront cache |
| `checkout.started` · `checkout.abandoned` | Email captured; no order after the threshold | Analytics, recovery emails |
| `payment.authorized` · `payment.captured` · `payment.failed` | Payment session transitions | Checkout completion, alerts |
| `payment.disputed` | A provider reports a dispute of a payment, or another state of one (P8-WP7) | The order's timeline |
| `order.placed` · `order.paid` · `order.cancelled` · `order.updated` | Order lifecycle; `order.updated` for tags and archiving | Notifications, customer aggregates, analytics |
| `order.fulfilled` · `fulfillment.updated` | Fulfillment created or tracking changed | Notifications |
| `order.payment_action_requested` · `order.capture_due` | Staff asked to take a held payment or to give it up; a held payment ends within a day (P6-WP7) | Payments through the worker; notifications |
| `draft_order.sent` | Staff sent the payment link of a draft order (P6-WP7) | Notifications |
| `refund.requested` | Staff asked for a refund that the payment's provider makes (since P4-WP9) | The worker, which asks the provider |
| `order.refunded` | Money was given back, by the provider or by hand | Notifications, customer aggregates, analytics |
| `customer.created` · `customer.updated` | Customer changes | Segments, analytics |
| `subscription.changed` | Plan or billing status changes | Entitlements cache, store lifecycle |
| `webhook.disabled` | A webhook failed for seven days and was switched off (`webhookId`, `name`, `host`, `failingSince`; since P8-WP2) | The email to the store's owners |
| `app.installed` · `app.uninstalled` | A store agreed to an app for the first time, or it was uninstalled (P8-WP3) | The `webhooks` module, which sends the app its events and tells it that it is gone |
| `bulk_job.finished` | Import or export completes (not emitted yet: it joins with its first consumer) | Notifications |

### 11.3 Outbound webhook delivery (P8)

Built in P8-WP2 by the `webhooks` module. The guide for whoever writes a receiver is the site's `/developers/webhooks`; an integration test runs the receiver printed there.

- **Topics.** `WEBHOOK_TOPICS` in `packages/contracts/src/webhooks.ts` names the events programs outside may hear of, and the permission their data needs. The other events of §11.2 are between the platform's own parts, and nobody outside may build on them. The body is the event's envelope (§11.1).
- Headers: `SB-Topic`, `SB-Event-Id`, `SB-Store-Id`, and `SB-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the subscription secret>`.
- Receivers verify the signature, reject timestamps older than five minutes, and deduplicate on `SB-Event-Id`.
- A delivery succeeds on any `2xx` within ten seconds; redirects are not followed, and the answer's body is not read. Failures retry with exponential backoff for up to 48 hours: after 30 seconds, then three times as long each time up to 8 hours, 13 attempts in all. An endpoint failing continuously for seven days is disabled, what waits for it is cancelled, and the store's owners are told by email.
- Delivery is at least once and in no order: a receiver that needs the latest state asks the API for it.
- A new secret signs from the first moment, and the one before it for 24 hours more; until then the header has two `v1`.
- The log keeps each delivery for 30 days with its attempts, the status and the time of the last answer, and the body. What failed for good stays there and can be sent again: a replay is a new delivery with the same event identifier and body. A test (`webhook.test`) is tried once and says nothing about the endpoint's health.
- A plan without `api.access` sends nothing new, and neither does a webhook that is off: the event is not kept for later.
- **Apps** (P8-WP3) have one address and one list of topics for all stores, which their registration names; deliveries are signed with the client secret. Merchants do not see these webhooks, they do not count among the 20, and failing never switches them off. An app hears only of events whose data the store let it read. `app.uninstalled` is the last thing it hears of a store. A partner's app needs no `api.access` in the store's plan; a custom app does.
- Destinations must be public HTTPS addresses; private and link-local ranges are refused (see [Security §6](07-security-and-compliance.md#6-application-security-controls)).

## 12. OpenAPI and SDKs

- An OpenAPI 3.1 document per surface is generated from contracts at build time and published as a build artifact; a human-readable reference is served in non-production environments. `pnpm openapi` writes them to `apps/api/dist/openapi/<surface>.json`; the reference is at `/reference/` (Scalar). Schemas named with `.meta({ id })` become components.
- First-party clients (`packages/api-client`) derive types directly from contracts.
- `packages/sdk` is the public TypeScript SDK for the Admin and Storefront APIs (P8-WP1), generated from the OpenAPI documents by `pnpm gen:sdk` and versioned with semantic versioning. It is not on npm until the owner publishes it.
- The developer portal is the site's `/developers`: guides and the changelog (`apps/web/content/developers/`), and a reference made from the contracts when it is asked for. The Admin API's reference has only what an API token can call. `/developers-openapi/{admin|storefront}` answers the documents behind it.

## 13. Checklist for any API change

1. Contract added or changed in `packages/contracts`, with a permission and documented errors.
2. Change is additive, or a new major version is justified by an ADR.
3. Tenant-isolation test covers the endpoint (automatic for routes under `/stores/{storeId}`).
4. List endpoints are paginated, bounded and indexed.
5. Mutations that can be retried by clients accept an idempotency key.
6. Versioned resources honor `If-Match`.
7. Sensitive fields are write-only or redacted; errors leak nothing.
8. Contract tests and the OpenAPI diff pass; `pnpm gen:sdk` has run, and the changelog for developers (`apps/web/content/developers/changelog.md`) says what changed.
