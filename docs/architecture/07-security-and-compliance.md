# Security & Compliance

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [System architecture §7](01-system-architecture.md#7-multi-tenancy) · [API design](04-api-design.md) · [Non-functional requirements](../product/03-non-functional-requirements.md)

## 1. Objectives

1. **No store can reach another store's data** — by any path, including bugs in our own code.
2. **No cardholder data ever touches platform systems.**
3. **A stolen password is not enough** to take over a merchant account or the platform.
4. **Merchant- and shopper-supplied content is treated as hostile** wherever it is stored, rendered or fetched.
5. **Every privileged action is attributable** to a person, a time and a reason.
6. **Privacy obligations are met by design**, not by manual effort.

The baseline is OWASP ASVS Level 2 (NFR-SEC-01). This document names the controls; the phase that implements each is in the [implementation checklist](../delivery/02-implementation-checklist.md).

## 2. Data classification

| Class | Examples | Handling |
| --- | --- | --- |
| **Secret** | Passwords, session tokens, MFA secrets, provider credentials, signing keys | Hashed or encrypted at the application layer; never logged; never returned by an API; access only by the owning module |
| **Personal — shopper** | Names, emails, phones, addresses, order history | Tenant-isolated; tagged in the schema; exportable and erasable; absent from logs and analytics |
| **Personal — merchant** | Staff names and emails, billing details | Control-plane access rules; exportable and erasable |
| **Commercial** | Products, prices, orders, revenue, customers lists | Tenant-isolated; visible only to permitted staff of that store |
| **Operational** | Logs, traces, metrics | No secrets or personal data; pseudonymous identifiers only; time-limited |
| **Public** | Published storefront content | Cacheable; still integrity-protected |

## 3. Trust boundaries

1. **Internet → edge.** Everything from a browser or client is untrusted.
2. **Edge → application.** Only the edge reaches the origin; the origin rejects direct traffic.
3. **Storefront server → API.** Authenticated with short-lived service tokens; the store identity is asserted by the storefront and verified by the token.
4. **Application → database.** The runtime role cannot bypass row-level security; the system role is available only to designated system code.
5. **Application → external providers.** Outbound calls go through adapters with timeouts; inbound notifications are verified by signature.
6. **Merchant content → everyone else.** Rich text, custom code, uploads and URLs cross from one tenant into pages viewed by shoppers and staff.
7. **Platform staff → merchant data.** Crosses the tenant boundary on purpose and is therefore gated, time-limited and audited.

## 4. Threat model

| # | Threat | Controls |
| --- | --- | --- |
| T1 | **Cross-tenant access** — changing an identifier to reach another store's data | Membership check before any handler; repositories bound to the tenant transaction; forced row-level security; composite foreign keys; foreign resources answer `404`; automated isolation suite on every build |
| T2 | **Merchant account takeover** — credential stuffing, phishing | Argon2id hashing; breached-password check; rate limits and bot challenge; MFA; new-device alerts; session revocation; re-authentication for sensitive actions |
| T3 | **Session theft or fixation** | `HttpOnly`, `Secure`, `__Host-` cookies; opaque tokens stored hashed; rotation at sign-in and privilege change; idle and absolute timeouts; strict content-security policy |
| T4 | **Stored cross-site scripting** through product descriptions, pages, reviews | Server-side sanitization on write against an allow-list; framework escaping on output; a single audited component renders rich text; content-security policy |
| T5 | **Malicious custom code** in a theme stealing shopper data | Custom HTML only in sandboxed frames with an opaque origin; custom CSS checked and refused when it can load or run code (storefront §15); no custom code on checkout, order-status or account pages |
| T6 | **Cross-store cookie attacks** | Stores live on a separate registrable domain from the platform; that domain is registered on the Public Suffix List; cookies are host-only |
| T7 | **Cross-site request forgery** against the admin | `SameSite` cookies; strict `Origin` allow-list; mandatory custom header on state-changing requests; no state change on `GET` |
| T8 | **Checkout tampering** — altered prices or totals | Server-authoritative totals; the paid amount is verified with the provider before an order is created |
| T9 | **Payment replay or duplication** | Signature verification; deduplication by provider event; idempotent completion; unique order per cart in the database |
| T10 | **Server-side request forgery** through image-import URLs or webhook destinations | One hardened outbound fetcher (§6.5) for every user-supplied URL |
| T11 | **Malicious uploads** — scripted SVG, disguised files, decompression bombs | Content sniffing; size and dimension limits; SVG sanitization; private originals; served from a separate domain with `nosniff` |
| T12 | **Injection** | Parameterized queries only; validated, allow-listed sort and filter fields; no dynamic SQL from input |
| T13 | **Domain takeover** — claiming someone else's domain, or dangling DNS after removal | Ownership proof by a TXT record with the store's own secret; one verified store per hostname, held by a unique index; the platform's, private and blocked names (`DOMAINS_BLOCKED`) refused; release on removal, when the store closes, and three days after the proof is gone (P5-WP7; infrastructure §5). The edge gets certificates only for hostnames with a store |
| T14 | **Resource exhaustion** by one tenant or an attacker | Edge WAF and rate limits; per-store API limits and job concurrency caps; query timeouts; bounded lists; CDN caching |
| T15 | **Platform abuse** — phishing or fraudulent stores, spam through forms and email | Bot-protected sign-up; verified email before launch (the launch refuses otherwise, P5-WP9); abuse signals and takedown workflow; per-store outbound email limits (since P4-WP10 a test email goes only to whoever asks for it, 20 per store and hour); reviews only by whoever holds the address of a delivered order, one for each product, held back for staff or when they look like spam, and shown as plain text without links (P6-WP8); spam protection on forms (P5-WP6: limits per address and store, and a hidden field) |
| T16 | **Insider misuse** | Least-privilege staff roles; single sign-on with MFA; impersonation with reason, time limit and audit; alerts on unusual access |
| T17 | **Secret leakage** in code, logs or responses | Secret manager; envelope encryption; log redaction with tests; secret scanning; write-only credential fields |
| T18 | **Supply-chain compromise** | Lockfile and pinned versions; dependency scanning; restricted install scripts; software bill of materials; minimal, non-root container images |
| T19 | **Forged provider notifications** | Per-configuration signing secrets; timestamp tolerance; raw-body verification |
| T20 | **Enumeration** of accounts, orders or previews | Uniform authentication responses; unguessable tokens of at least 128 bits for order status and previews; rate limits |

The threat model is reviewed at the start of every phase that adds a new surface, and before each milestone.

## 5. Authentication and sessions

### 5.1 Merchants and staff

| Aspect | Rule |
| --- | --- |
| Passwords | Minimum 10 characters, no composition rules, checked against breached-password data; hashed with Argon2id at or above current OWASP parameters, tuned to roughly 100 ms; parameters stored with the hash and upgraded at sign-in |
| Sessions | Opaque 256-bit random token; only its hash is stored; cookie `__Host-` prefixed, `HttpOnly`, `Secure`, `SameSite=Lax` |
| Lifetime | Idle timeout 7 days; absolute lifetime 30 days; rotated at sign-in, after MFA and on password change; all sessions revoked on password reset |
| Email verification | Single-use token, valid 24 hours; required before a store can launch |
| Password reset | Single-use token, valid 60 minutes; response never reveals whether the email exists |
| Invitations | Single-use token, valid 7 days; bound to the invited email; only its SHA-256 stored; it travels in the link's fragment and the request body, never in a URL the server sees; resending replaces it |
| MFA (P7-WP5) | Codes of an authenticator app (RFC 6238; one step of clock drift either way), its secret sealed like payment credentials (§11), and ten recovery codes, stored as an HMAC under that secret. Every code works once. After the right password the session waits ten minutes for the code and opens nothing before it. 5 codes a minute and 20 an hour per account. A password reset keeps the second factor; whoever lost both the app and the codes is helped by an operator ([platform CLI](../operations/platform-cli.md)) |
| Passkeys (P8-WP7) | WebAuthn through `@simplewebauthn/server`, at most 20 per account, added to an account that keeps its password. A passkey is asked for with user verification and is enough on its own: it stands for the password and the second factor, at sign-in, instead of a code, and at a step-up. Every ceremony answers a challenge of the platform's, kept as a hash, once and within five minutes, for the admin's own origin. A signature counter that goes back is refused. A passkey nobody has, one that does not verify and a disabled account get the same words. Asking for challenges and answering them are limited apart. Adding and removing one is a step-up and is told by email. An organization that requires a second factor still wants the authenticator app, so that nobody depends on one device. The platform console takes no passkeys |
| MFA per organization | Its owners and admins, who need a second factor themselves, can require one: the organization's stores then answer `mfa_enrollment_required` to anyone without, and show nothing. The account itself still opens, so that one can be set up |
| External sign-in (P7-WP5) | One OpenID Connect provider of the platform's choice (`OIDC_*`): authorization code with PKCE, `state` and `nonce`, tied to the browser by a cookie of ten minutes. Accounts are linked by the provider's `sub`, the first time by an address the provider has verified. When the account's own address was never verified, linking replaces its password, ends its sessions and removes its second factor, since a stranger may have made it. A second factor set up here is asked for as well |
| Sign-in history and new browsers | Every attempt on an account is kept for 90 days for its owner. A browser is known by a random cookie of 180 days (stored hashed); signing in from an unknown one, and changes to the second factor, are told by email |
| Step-up | Payment settings, changes of a member's role (ownership among them) or of what a store's own role may do, store closure, making, changing and rotating API tokens, letting an app into a store, and changes to MFA and external accounts require authentication within the last 15 minutes: a passkey, or the code for accounts with MFA, for which the password is not enough, else the password. A route says so with `stepUp` in its contract. It is asked only after the permission was found. Revoking an API token asks for none, and works in a store that is out of service, so that stopping a leak never waits |
| Abuse protection | Rate limits per IP and per account; progressive delay; bot challenge after repeated failures |

### 5.2 Shoppers

- Guest checkout needs no account.
- Sign-in uses a six-digit one-time code sent by email: valid 10 minutes, five attempts, rate-limited per email and IP.
  - Asking for a code answers the same whether or not the store knows the email. A wrong, used or expired code and a disabled account are refused with the same words.
  - Only the newest code of an email works. The worker makes the code when it sends it, so it is in neither the database, which keeps an HMAC under a key derived from `PREVIEW_TOKEN_KEYS`, nor the queue.
  - Limits, each per 15 minutes: 5 codes per email and store, 20 codes and 30 attempts per IP. The storefront server names the shopper's IP (`X-Shopper-IP`) when its own `TRUST_PROXY_HOPS` says how many proxies to believe. **Without that setting only the limits per email and per code apply.**
- The session cookie is host-only on the store's domain, `HttpOnly`, `Secure`, `SameSite=Lax`, and valid for that store only. A session lasts 30 days. Signing out, a changed email and a disabled account end it on the server; signing out also forgets the cart on that device.
- The account's pages (storefront §10) run no script. Their policy is `default-src 'none'` with their one stylesheet by its hash, the store's own fonts, and forms to the store itself; every form passes the same-origin check of §6.3.

### 5.3 Services and platform staff

- **Storefront → API:** signed service token (HMAC-SHA256), five-minute lifetime, audience-bound. The keys are a ring, `STOREFRONT_SERVICE_KEYS`: the first signs, every one verifies, so a key is rotated by putting the new one first and removing the old one once its tokens have expired.
- **Theme previews:** a preview token opens one draft theme of one store for an hour. Its ring, `PREVIEW_TOKEN_KEYS`, is the API's alone: the storefront passes the token on and cannot make one. The editor's frame is sandboxed, so a page in it cannot take the admin's window elsewhere, and both sides of the bridge check the origin, the window and the shape of every message (P5-WP1). A shareable preview link (P5-WP4) carries 256 random bits instead, stored as a hash, valid for at most 30 days and revocable; whoever has it sees one unpublished theme of one store and can change nothing. Making and revoking one is audited, without the token.
- **Order status pages** (P4-WP7): the token in the address is an HMAC of the order's identifier under a key derived from `PREVIEW_TOKEN_KEYS`; the database holds its SHA-256 alone. The link can be made again for a later email as long as the key stays in the ring; pages opened with a token already sent out go on working without it.
- **Platform staff:** separate origin and session realm; single sign-on; MFA mandatory (NFR-SEC-05); short sessions.

## 6. Application security controls

### 6.1 Input and output

- Every request is validated at the boundary against its contract. Unknown fields are rejected on writes. Bodies, strings and arrays have size limits.
- Rich text is sanitized **on write** against an allow-list of tags, attributes and URL schemes, and rendered through one audited component. Since P2-WP2 the API's `DomPurifyRichTextSanitizer` (`apps/api/src/runtime/security/rich-text.ts`, DOMPurify on jsdom) keeps `p`, `br`, `h2`–`h6`, `strong`, `b`, `em`, `i`, `u`, `s`, `sub`, `sup`, `code`, `pre`, `blockquote`, `hr`, `ul`, `ol`, `li`, `a`, and tables (`table`, `thead`, `tbody`, `tfoot`, `tr`, `th`, `td`). It keeps the attributes `href`, `title`, `colspan` and `rowspan`. Links go to `https:`, `http:`, `mailto:` and `tel:`, or relative to the store (`/`, `#`, `?`). Other elements are dropped but their text stays. Scripts, styles, event handlers, `id`, `class`, `style`, `target`, data attributes, images and embedded content are always removed. Plain-text fields (titles, tags, SEO texts) are stored as given and escaped on output.
- Output is escaped by the framework by default. Raw HTML rendering exists in exactly one place.
- The admin, a high-privilege surface, never renders merchant-authored HTML unsanitized.
- Redirect targets are validated against an allow-list to prevent open redirects.
- **Emails of a store** (P4-WP10): every value is escaped by the layout, and a tracking address becomes a link only when it is `http(s)`. The admin shows a preview in a frame with an empty `sandbox`: no scripts, no origin. Reports in the bounce mailbox come from anyone, so they are only looked up by the `Message-ID` they quote and change nothing but the status of that email.
- **Merchant-editable email templates** (P6-WP6) have variables and nothing else: a `{{name}}` of a fixed list per email is replaced by its value in one pass, so a value that looks like a variable stays text. There is no expression, no loop and no access to an object. The result goes through the layout, which escapes it; markup a merchant writes is shown as it is written. A subject with a line break or a control character is refused when it is saved, and line breaks in values are flattened when it is sent, so no header can be added.
- **Links to a draft order** (P6-WP7) carry an HMAC of the cart under a key of their own. Whoever has one can see and pay the order, as with an order's page, and can change nothing the store agreed to.

### 6.2 Browser protections

| Control | Setting |
| --- | --- |
| Transport | HTTPS only; HSTS on all platform and store domains |
| Content-security policy | Strict, nonce-based for the admin and for checkout, order-status and account pages; a baseline policy for themed storefront pages |
| Framing | Admin: not frameable. Storefront: frameable only by the admin origin, and only in draft mode. Live store pages send `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`; draft pages send `frame-ancestors <ADMIN_URL>` and `Referrer-Policy: no-referrer`, which keeps the preview token in the URL from leaking; the storefront's platform pages (unknown store, unavailable) send `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'` (P3-WP4) |
| Cross-origin requests | The Auth, Admin and System APIs accept only the admin origin (`ADMIN_URL`), with credentials; the Platform API accepts only the console's (`CONSOLE_URL`), and none while it is not set; any other origin gets no CORS headers, so browsers withhold the response. Preflights are answered for the admin origin with the methods and the headers it may send (`Content-Type`, `X-Requested-With`, `Idempotency-Key`, `If-Match`, trace context), cached 10 minutes; responses expose `X-Request-Id`, `ETag`, `Idempotent-Replayed`, `RateLimit-*` and `Retry-After`. The Storefront API answers pages of every origin (`Access-Control-Allow-Origin: *`) and never allows credentials: it reads no cookie. Its preflights allow `X-Publishable-Key`, `X-Preview-Token`, `If-None-Match`, `Idempotency-Key`, `Content-Type` and trace context, not `Authorization`, and responses also expose `X-Cache-Tags`. A publishable key may be limited to origins; that keeps other sites from using it, and is no access control, since a server sends any `Origin` |
| API responses | Every API response sends HSTS (`max-age=63072000; includeSubDomains`), `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` and `X-Frame-Options: DENY`: it is JSON that no page may run or frame. The API reference page outside production keeps every header but the policy |
| Other headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy` |

### 6.3 Request forgery

Cookie-authenticated, state-changing requests must present an `Origin` on the allow-list **and** a custom header that browsers will not send cross-site without a successful preflight. Stores being on a different registrable domain means no merchant-controlled page is ever same-site with the admin.

The API applies this to every request other than `GET` to the Auth, Admin and Platform APIs, with or without a session cookie, so that sign-in cannot be forged either: the request needs the admin's `Origin` (the console's for the Platform API) and a non-empty `X-Requested-With`, or it is refused with `403 forbidden` before its body is read. Every browser sends `Origin` with such requests. Requests with an `Authorization: Bearer` header to a route of a store are exempt (P8-WP1): a browser never adds that header by itself, and a session cookie beside it is refused with `401`. The typed client (`packages/api-client`) sends the header.

The storefront's own endpoints that change a shopper's cart (P4-WP2) are on each store's host, and stores are siblings under one domain, where `SameSite` does not help. They accept a change only when the browser says it comes from the same origin: `Sec-Fetch-Site: same-origin`, or, from a browser that does not send it, an `Origin` that names the request's own host. Anything else is refused with 403 before its body is read.

### 6.4 Uploads

Declared type and size are checked before an upload slot is issued; after upload the real content type is sniffed, images are measured, and SVG is sanitized. Originals are private. Public delivery is through signed transform URLs on a separate domain. Anything that is not an image is served as a download.

As built in P2-WP1:

- **Slots.** JPEG, PNG, GIF, WebP, AVIF and SVG; at most 20 MiB (SVG 2 MiB). The pre-signed URL signs the content type and length, so storage refuses any other.
- **Inspection** trusts only the bytes: the real type replaces the declared one, a file that is no accepted image fails, and so does a file of another size than declared. Dimensions come from the header; more than 50 megapixels or a side over 16,384 pixels fails without decoding, which stops decompression bombs. imgproxy's own limit (`IMGPROXY_MAX_SRC_RESOLUTION`, 50 megapixels by default) is the second line.
- **SVG** must be UTF-8, must not declare a document type or entities, and must be an SVG document rather than a page that contains one. DOMPurify (SVG profiles) then removes scripts, event handlers, `foreignObject`, animation of links and handlers, every link that does not point inside the file, and styles that load anything (`url()` of another file, `@import`). The clean file replaces the upload; one with no SVG root left fails. Shoppers see SVG only rasterized by imgproxy.
- **Failed files** are deleted from storage at once; their records stay a day so the merchant can read why.
- The corpus of hostile files is `apps/api/src/modules/media/test-support/corpus.ts`, run by the unit and integration tests.

### 6.5 Outbound requests to user-supplied addresses

All such requests — importing images by URL, verifying domains, delivering webhooks — use one fetcher that:

1. allows only `https` (and `http` for image import), on standard ports;
2. resolves the hostname and rejects private, loopback, link-local and cloud-metadata addresses;
3. connects to the resolved address it validated, so DNS cannot change between check and use;
4. re-validates on every redirect, with a redirect limit;
5. enforces response size and time limits.

The fetcher is `apps/api/src/runtime/security/outbound-fetcher.ts` (P2-WP7). It refuses an address in any of the IANA special-purpose ranges of IPv4 and IPv6 — so also IPv4-mapped, NAT64 and 6to4 forms of private addresses — and any IPv6 address outside global unicast; URLs with credentials, a port other than the scheme's own, or a host that resolves to any refused address; and redirects beyond five. A request has 20 seconds in all, redirects included, and a body over its limit is cut off as it streams. Every refusal has a reason (`scheme`, `port`, `credentials`, `address`, `redirects`, `status`, `too_large`, `timeout`, …), which an import's error report shows. The request-forgery corpus (`outbound-corpus.ts`) lists the addresses, encodings and redirects that must be refused, and the tests run every entry. A webhook (P8-WP2) goes by `post`: `https` and a domain name only, no redirect followed, ten seconds, and the answer's body not read, so an endpoint learns nothing by proxy; its address is looked up and checked at every delivery, not only when it is saved. Code owners review the fetcher and its corpus (§15).

### 6.6 Rate limiting and bots

Edge rules protect against volumetric attacks; application limits are per store and per client ([API design §8](04-api-design.md#8-rate-limiting)). Sign-up, sign-in, password reset, one-time codes, contact forms and newsletter sign-up are bot-protected.

The contact form and the newsletter (P5-WP6) take a burst of 5 and then 10 an hour from one address, and in all a burst of 30 and 60 an hour (contact) or 100 and 600 (newsletter) per store, so that a flood stops whatever addresses it comes from. The password of a store that is not open yet takes the same per address, and in all a burst of 100 and 600 an hour. A field no person sees, filled in, makes the storefront drop the message without a word. Both answer the same whatever is known about the email address.

### 6.7 Errors and logs

Error responses carry a stable code and a request identifier — never stack traces, queries, or anything about another store. Logs are structured; a redaction list removes secrets and personal data, and tests prove it. Errors in logs and error reports are serialized through an allow-list of fields, without the values drivers attach to them (query parameters, row values, command arguments). Exported traces carry no query strings, and error reports no request or user data (infrastructure §8).

### 6.8 Apps (P8-WP3)

[ADR-027](../adr/0027-apps-are-oauth-clients-installed-per-store.md) holds the design; these are its guarantees.

- **Consent.** Only a person with `apps:manage` and a fresh proof lets an app in, sees who made it and what it may do, and cannot give what they do not hold themselves. The browser goes to an address the app registered, exactly as registered, or nowhere: a request with another address is refused on our page.
- **Tokens.** Codes last a minute and work once; the exchange needs the client secret and the PKCE verifier. Access tokens last an hour. A refresh token is replaced at every use, and one that comes back later ends every token of the installation, since somebody else has it. The database holds hashes only.
- **Limits at every request.** What an app may do is what the store agreed to *and* what the app is registered for at that moment. Uninstalling, deleting the app and taking a permission away hold at once. Routes for people only stay closed to it.
- **Its page in the admin** is a sandboxed frame of another origin that cannot move the admin's window. The bridge (`@sb/contracts/app-bridge`) answers only that frame at that origin, checks the shape of every message, shows messages under the app's name, and moves only within the store's admin. The page learns who is there from a token signed for the app that lasts a minute.
- **Events** go through the hardened fetcher (§6.5). The app is told when it is uninstalled, and has to delete what it holds of the store.

## 7. Authorization and tenant isolation

- Authorization is **deny by default**: every admin route declares one required permission, and a build check fails if one does not ([API design §5](04-api-design.md#5-authorization)).
- Access requires store membership **and** permission **and** plan entitlement.
- Tenant isolation is layered as described in [System architecture §7.4](01-system-architecture.md#74-isolation-layers). The two independent enforcement layers are application scoping and forced row-level security.
- **Verification:** an automated suite creates two stores and, for every tenant endpoint discovered from the API contracts, asserts that an actor from one store cannot read, list, modify or delete the other's resources. New endpoints are covered automatically. A second test deliberately removes an application-level filter and proves that the database still blocks the access.

## 8. Payment security and PCI scope

- Card details are entered only on pages of the payment provider or the bank, or into fields the provider hosts. Platform systems store a provider reference, an amount and a status — never card numbers, security codes or authentication data. This is the basis for PCI DSS **SAQ A** eligibility (NFR-SEC-04).
- Pages that host the provider's fields load no third-party script other than the provider's, carry a strict content-security policy, and have their script inventory monitored for unexpected change: each night, and after every release, the server fetches the checkout as a shopper's browser would and compares its policy and scripts (`checkout-page`, alert `CheckoutPageChanged`, P7-WP8).
- As built in P4-WP7, the store's checkout, order and account pages run no script but one of the platform's own, allowed by its hash (`default-src 'none'`, no other origin but that of the pictures shown), and the shopper pays on the provider's page.
- Merchant provider credentials are **envelope-encrypted**: a data key from the key-management service encrypts the credential; only the encrypted credential and the key reference are stored. Decryption happens only inside the payments module at the moment of a provider call. Credentials are write-only in every API and UI: an answer has only the last four characters of the account's identifier.
- As built in P4-WP6: `SecretBox` seals each configuration with a new AES-256-GCM data key, wrapped by the key ring `CREDENTIAL_KEYS` and bound to the store and the configuration, so that a sealed value moved to another row does not open. The first key wraps, every key opens; an old key is removed only when nothing is sealed with it any more, which `platform secrets rotate` brings about: it seals every secret of the database again with the first key (P7-WP8; `key-rotation.int.test.ts` is the drill). Losing the ring loses the credentials: it is backed up apart from the database. The logger redacts credential fields, and `payments.int.test.ts` searches every log line, answer and table for a credential that was just used.
- Test and live credentials are stored and used separately; test mode can never touch live credentials.
- Checkout and payment paths were reviewed against §4 in P4-WP12:

  | Threats | What was looked at | Result |
  | --- | --- | --- |
  | T1 | Payment, session, transaction and refund identifiers of another store; a payment session used with another cart | Covered: tenant transactions, and `complete` answers `404` unless the session belongs to the cart whose token was given |
  | T8 | Prices, totals, currency, discount and shipping sent by a browser; a paid amount that differs | Covered: totals are computed on the server and frozen with the payment; `expectedTotal` can only refuse. The order is made only when the frozen total equals the payment's amount |
  | T9, T19 | Repeated, delayed, reordered and forged notifications; a forged return from the provider | Covered: a notification and a return are only a reason to ask the provider. `payment-faults.int.test.ts` |
  | T9 | A payment given back by hand, then settled again | **Found and fixed:** it could still become an order, and its cart stayed locked. Settling now looks at the ledger first |
  | T12 | The return address | Covered: `http` or `https`, on the store's primary domain only |
  | T14 | One account making a provider look away to every store | **Found and fixed:** Zarinpal's "too many attempts" (−12), which one merchant or shopper can cause, opened the circuit breaker for all stores in the process. It now counts as an answer |
  | T14 | Valkey that accepts connections and does not answer | **Found and fixed:** requests waited without end. Commands now fail after 500 ms and the limits fall back to the process |
  | T14 | Holding a store's stock by starting payments that are never made | **Open, medium:** a hold lasts at most 30 minutes, and starting payments counts against the limits per cart, and per store and address for headless callers. Since P0-WP8 attempts through the storefront also count per store and shopper's address (1 a second, burst 60). Still open: one attempt can hold a large quantity, and many addresses share nothing. The bot challenge needs a provider, which waits for a hosted service to be allowed |
  | T14, T19 | Notifications are stored before their signature is checked, and rejected ones kept for 90 days | **Open, low:** no adapter in production receives notifications, so every address answers `404` before anything is stored. To settle with the first adapter that does |
  | T17 | Credentials and tokens in logs, answers and errors | Covered: tested in `payments.int.test.ts`; alerts name the store and the payment, never the shopper |
  | T20 | Guessing carts, payments and order pages | Covered: random or keyed tokens of 256 bits, stored as hashes, compared in constant time |
  | SAQ A | Card data on any page or in any table | Covered by design: Zarinpal's own page takes the card. The platform reads neither the card number nor its hash from the answers |

- Evidence for the self-assessment: [PCI evidence](../compliance/pci-evidence.md). Open for legal review: the platform's own obligations as a service provider to merchants.

## 9. Data retention

Retention is enforced by scheduled jobs and partition drops (NFR-PRIV-04). Periods are defaults, configurable where the law of the launch market requires.

| Data | Kept for | Then |
| --- | --- | --- |
| Orders, transactions, invoices | Life of the store, and the legal retention period after it (default 10 years) | Deleted; personal data anonymized earlier on a valid erasure request |
| Customers | Until erased on request or the store is deleted | Anonymized or deleted |
| Carts without an email | 30 days after last activity | Deleted |
| Carts with an email (abandoned checkouts) | 90 days | Deleted |
| Merchant sessions | 30 days after they end (revoked, idle or expired) | Deleted nightly (`scheduled.identity_cleanup`) |
| Sign-ins of an account · browsers it was used from | 90 days · 180 days after their last use | Deleted nightly (`scheduled.identity_cleanup`) |
| Emailed account tokens (email verification, password reset) | 1 day after they were used or expired | Deleted nightly (`scheduled.identity_cleanup`) |
| Shopper sign-in codes and sessions | 1 day after they end | Deleted nightly (`scheduled.customer_sign_in_cleanup`) |
| Idempotency keys | 24 hours | Deleted |
| Usage of API tokens, by day and operation | 90 days | Deleted nightly (`scheduled.retention`) |
| Webhook deliveries with their bodies | 30 days | Deleted nightly (`scheduled.retention`) |
| Audit logs, of stores and of the platform | 24 months (minimum 12) | A month's partition dropped once all of it is older (`scheduled.retention`, P7-WP6). The database refuses to drop the last 12 months, whoever asks |
| Outbox events | 30 days | A month's partition dropped once all of it is older (`scheduled.retention`); a month with an event that was never published stays |
| Record of the events a subscriber has handled | 90 days | Deleted nightly (`scheduled.retention`) |
| Provider notification payloads · email log | 90 days | Deleted nightly (`scheduled.payment_nightly`, `scheduled.email_log_cleanup`) |
| Messages of the contact form | 30 days | Deleted nightly with the email log |
| Invitations · preview links of themes · sessions of platform staff | 90 days after they were accepted, revoked or expired · 30 days after they end · 30 days after they end | Deleted nightly (`scheduled.retention`) |
| Addresses on the waiting list | 365 days after they asked, or were invited | Deleted nightly (`scheduled.retention`) |
| Analytics events (raw) | 14 months; aggregates are kept | A month's partition dropped (`scheduled.retention`) |
| Records of cookie consent | 2 years | Deleted nightly (`scheduled.consent_cleanup`) |
| Visits under way (Valkey) · the daily salt of visitor pseudonyms | 30 minutes after the last page · 2 days | Expired; nobody can then tell whose a pseudonym was |
| Import and export files | 7 days | Deleted |
| Application logs · traces | 30 days · 14 days | Expired |
| Database backups | 35 days | Expired |
| Closed stores | 30 days in which the owner can reopen | Files, search documents and rows deleted nightly (`scheduled.store_deletion`, P7-WP3), with its members, keys and domains; backups age out |
| Orders, payments, refunds, shipments and invoices of a deleted store | 10 years after its deletion | Kept for tax and commercial law, without the customers' accounts, notes, visits, or the credentials of payment providers; then deleted by the same job. The periods need legal advice |

## 10. Privacy

| Topic | Position |
| --- | --- |
| **Roles** | For shopper data the merchant is the controller and the platform is the processor. For merchant account data the platform is the controller |
| **Agreements** | Terms of service, privacy policy, data-processing agreement, acceptable-use policy, cookie policy and the list of sub-processors: texts in `packages/i18n/src/legal/`, versions in `LEGAL_VERSIONS` of the contracts, pages at `/legal/…` of the admin. Everybody accepts the terms and the privacy policy for themselves, and an owner the data-processing agreement for the organization, before anything else of the admin opens; a new version is asked for again. `platform.legal_acceptances` keeps the document, version, person, time, address and browser, and can only be added to. The texts are drafts, and say so, until counsel has read them |
| **Sub-processors** | A published list (hosting, email, payments), updated before a new one is used: [sub-processors](../compliance/sub-processors.md) |
| **Taking data along** (DAT-002) | “Export everything” gives a store as one ZIP: CSV files, every other record as JSON, original media. It needs the permission to read each part, works in a closed store too, and leaves out passwords, tokens and credentials (`system/store-archive.ts`, where a test has every table decided) |
| **Data-subject rights** | Merchants fulfil shopper requests on the customer's page: a copy of everything the store holds, as JSON, and an erasure (CUS-006; P7-WP6). Each module registers what it holds with `PersonalData` of the customers module, and the erasure is one transaction over all of them, orders placed with the same email included. It is refused while an order is not finished or a payment is under way, asks for the password again, and is audited. Orders, their amounts, taxes and lines stay without the person; a visit is cut from the order it led to; answers kept for retries are emptied. Work that copies an address, such as writing an email into the log, shares a lock of the store with it (`personal-data-lock.ts`), so nothing is written back afterwards. Backups age out in 35 days, and export files in 7. The search index holds products alone. What is held where: [data map](../compliance/data-map.md) |
| **Consent** | Marketing consent is stored with time and source; every marketing email has one-click unsubscribe (RFC 8058) through a link whose token is an HMAC over the store and the customer: opening it changes nothing, and a request from elsewhere can only withdraw (P6-WP1). Cookie consent has two categories, statistics and marketing, and is recorded per visitor (SFR-011; P6-WP5). Where the law asks for consent first, nothing that is not necessary leaves a page before a yes, the platform's own counting included; elsewhere visitors can refuse at any time, and a browser with Global Privacy Control has refused. The region is read from the browser's time zone, so that every visitor gets the same cached page and no address is looked up; a zone that is not known to be elsewhere counts as one where consent comes first. Refusing is as easy as accepting, and “Privacy choices” is at the foot of every page |
| **Analytics** | First-party and pseudonymous: no raw IP addresses stored, no cross-site identifiers, no third-party cookies set by the platform, and no cookie at all for counting (P6-WP4). A visitor is an HMAC of the store, their address and their browser under a salt that is made anew each day and gone after two; a visit lives in Valkey for half an hour. Crawlers are not counted |
| **Pixels of merchants** (SFR-012) | Chosen by identifier, never as code; loaded in the browser only with the consent of their category (Tag Manager, whose tags can be anything, needs both). Never on the checkout or an account page. An order's page, whose address is a secret, frames a page of the store with an address that says nothing, sends no referrer, and tells it once what was bought, without the shopper's details |
| **What apps add to pages** (P8-WP6, [ADR-030](../adr/0030-apps-reach-a-storefront-through-frames.md)) | Pages of the app in sandboxed frames with an opaque origin: they reach no page, cookie or storage of the store. Embeds and pixels are off until somebody switches them on, and a pixel always needs consent. Before a yes for its category, nothing is asked of the app's server. Addresses and messages say which store and page it is and what was bought, never who the shopper is. Never on the checkout, an account page or an order's page itself |
| **Minimization** | Collect only what a feature needs; personal-data columns are tagged, which drives export, erasure and redaction |
| **Location** | Data is stored in the region chosen in decision D3. Regional cells are the path to data-residency requirements |

## 11. Secrets and key management

- Runtime secrets come from the secret manager, injected at start. Nothing secret is committed, baked into an image, or shipped to a browser.
- Each environment has its own keys and secrets. Production access is restricted and logged.
- Rotation: service signing keys and webhook secrets every 90 days; database credentials through the platform's rotation mechanism; encryption keys rotated by the key-management service with old versions kept for decryption.
- A rotation drill is part of launch hardening (P7-WP8), and a leaked-credential runbook exists before the first production deployment.

## 12. Audit logging

**Recorded:** sign-in and sign-out, failed sign-ins, password and MFA changes; membership, role and invitation changes; changes to payment, tax, shipping, checkout and domain settings; theme publishing; refunds, cancellations and manual payment marks; data exports and erasures; API token and app changes; every platform-staff action and impersonation session.

**Each entry:** actor (user, staff, app or system; `anonymous` for a failed sign-in, whose author proved nothing), action, target, time, IP address, user agent, request identifier, and a summary of what changed. An entry never holds a secret, a password, a token, or the address typed into a failed sign-in.

**Where:**
- A store's entries go to `tenant.audit_logs`. Every other entry goes to `platform.audit_logs`: organization- and account-level changes, sign-ins, and invitation acceptances (with the organization and store).
- Every Admin API route that changes something declares its action in its contract (`audit: 'member.removed'`, API design §5), and `defineRoute` refuses such a route without one.
- For a route of a store, the endpoint interceptor records the entry in the request's unit of work after the handler succeeds. Its target is the identifier in the response or the path. Its summary is the fields of the body plus whatever the handler notes (`noteAudit`, for example the new role).
- Account-level routes and the Auth API are recorded by their use cases, in the transaction of the change.
- Either way, an entry exists exactly when its change was committed. The address and user agent come from the request and are never written to the logs (§8).
- An integration test calls every audited route and checks its entry, so a new route cannot go unaudited unnoticed.

Failed sign-ins that the attempt limits refuse are not recorded, so an attack cannot flood the log; the limits themselves are logged.

**Integrity:** the runtime role can insert and read audit rows but not update or delete them, and has no privilege on the partitions themselves. Entries are retained per §9 and exposed to merchants under Settings → Audit log (IDN-008, P7-WP5): the store's own entries and those of the platform's log about the store or its organization, filtered and exported as CSV. What the platform's staff did is shown as the platform's, without their names, addresses or notes.

## 13. Platform staff access

| Role | Can |
| --- | --- |
| Support | View organizations and stores; impersonate read-only with a reason |
| Finance | View and adjust subscriptions, credits and invoices |
| Trust & safety | Review abuse reports; suspend and reinstate stores; review the source of partner themes ([ADR-028](../adr/0028-partner-themes-are-reviewed-and-built-in.md)) and the listings of partner apps, and take apps down ([ADR-029](../adr/0029-listed-apps-are-limited-to-what-was-reviewed.md)) |
| Admin | All of the above; close stores; manage flags, plans and the theme catalog; elevated visits; read the staff list and the platform's audit log |

Rules: least privilege by default; single sign-on and MFA; no shared accounts; production database access is just-in-time, approved and logged. **Impersonation** requires a reason, lasts at most 60 minutes, is read-only unless explicitly elevated, shows a persistent banner, cannot reach billing payment methods, provider credentials or security settings, and is visible to the merchant in their audit log (PLT-002).

**The console (P7-WP4)** is `apps/platform-admin`, on an origin of its own (`CONSOLE_URL`); only that origin's pages may use the Platform API, and they may use nothing else.

- **Signing in** takes the staff member's own account and its second factor, always: with the password, or at the single sign-on provider of §5, which must already be linked to the account. Somebody who is not staff, or has no authenticator app, gets the answer of a wrong password. The session has its own cookie (`__Host-sb_console`), ends after 8 hours or 30 minutes without use, and opens nothing in the admin; the admin's session opens nothing here.
- **Roles** are in the route contracts (`staff`), checked by the API on every request against `platform_staff`, so that a revocation counts at once. The console only hides what the role may not do. The role × route table of the tests reads the same contracts.
- **Every route names its audit action**, those that only read too, and a test fails when a call leaves no entry. Changes carry a reason. What happens to a store is also in the store's own audit log, without the staff member's name.
- **The API has no more database rights for it.** The console's routes run as `sb_runtime`. What only `sb_system` can do stays with the worker (the figures) and `pnpm platform` (granting and revoking staff): nobody can make themselves staff from a browser.
- **A visit** is a session of the staff member in the merchant admin that is bound to one store. The console gets an address that works once, within a minute; the code in it is after the `#`, where no server log sees it. A visit without elevation is refused every change (`support_read_only`). None reaches the permissions of `SUPPORT_EXCLUDED_PERMISSIONS` (`support_excluded`): staff, plan and billing, payment credentials, apps, exports and erasure, transfer and closing. The account's own routes, other stores and organizations are closed to it. Whoever began it, or an admin, ends it from the console at once, and revoking a staff member, or changing their role, ends their visits.

Staff are granted, changed and revoked with `pnpm platform`, which also does most of what the console does, for the day the console is not there ([runbook](../operations/platform-cli.md)). It has no sign-in: its authority is the database credentials it runs with, so it runs only under the access above, and every command is audited with the operator's name.

## 14. Trust and safety

- An acceptable-use policy defines prohibited stores and products.
- Signals: sign-up velocity, disposable email domains, brand-impersonation keywords in handles and domains, payment-failure anomalies, abuse reports, spam complaints.
- Workflow: report → review queue → warn, restrict or suspend → appeal. The queue is **Abuse reports** in the console (P7-WP4): staff enter a report, take it, and resolve it with an outcome (dismissed, warned, suspended, closed) and a reason; suspending or closing the store is part of resolving. Everybody else reports at `/report-abuse` of the admin (`POST /auth/v1/abuse-reports`), a few an hour from one address. Suspension takes the storefront offline with an unavailable page and is recorded with its reason (PLT-003).
- **Signals are looked for each hour** by the worker (`scheduled.trust_signals`, P7-WP8): a store's name, handle or domain that borrows a known one; an owner with a throwaway mailbox; five new accounts from one address in a day; 20 live payments in a day of which 70% fail; emails that are called spam (3 and over 0.3%) or come back (20 and over 10%). Each becomes one report with the source `signal`, once for good or once a week, and stops nobody: a person decides.
- Legal and law-enforcement requests follow a documented, logged process: [incidents](../operations/incidents.md).

## 15. Secure development lifecycle

| Stage | Practice |
| --- | --- |
| Design | Threat-model review when a phase adds a surface; ADR for security-relevant decisions |
| Code | Security checklist in the pull-request template; mandatory review by a code owner for authentication, authorization, payments, row-level-security helpers and the outbound fetcher |
| Build | Static analysis, dependency scanning, secret scanning and license checks on every change |
| Test | Isolation suite; authorization matrix; XSS and SSRF test corpora; fault injection on payment paths |
| Release | Dynamic scan before each milestone; independent penetration test before GA and annually |
| Operate | Vulnerability response times of NFR-SEC-08; [disclosure policy](../compliance/disclosure-policy.md) and `security.txt`; [least-privilege review](../compliance/access-review.md) twice a year |

## 16. Incident response

1. **Detect** — alert, report or anomaly.
2. **Triage** — assign severity and an incident lead.
3. **Contain** — revoke, block, disable or roll back; preserve evidence.
4. **Eradicate and recover** — fix the cause, restore service, verify.
5. **Notify** — affected merchants, and regulators within legal deadlines when personal data is involved.
6. **Review** — blameless write-up with actions, within five working days.

Runbooks exist before GA for: leaked credential, suspected cross-tenant exposure, payment anomaly, compromised staff account, and denial-of-service. They are in [incidents](../operations/incidents.md) (P7-WP8).

## 17. Compliance roadmap

| When | Deliverable |
| --- | --- |
| P1 | Tenant-isolation suite; audit trail; authentication controls |
| P4 | SAQ A design verified on the real checkout; credential encryption |
| P6 | Cookie consent and consent records |
| P7 | Privacy tooling, legal documents and acceptance tracking, accessibility audit, penetration test, PCI evidence pack, incident runbooks |
| After GA | SOC 2 Type I, then Type II; ISO 27001 if the market asks for it |
| Per launch market (D1) | Local consumer, tax, invoicing and data rules reviewed with counsel before launch there |
