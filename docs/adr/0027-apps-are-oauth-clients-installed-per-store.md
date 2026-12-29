# ADR-027 — Apps are OAuth clients, installed store by store

- **Status:** Proposed (accepted when the owner merges P8-WP3)
- **Date:** 2026-12-29
- **Deciders:** repository owner

## Context

An API token (ADR-026) is for a program its merchant runs. An **app** is made once and used by many stores (API-006): the merchant has to see what it wants, agree, and be able to take it back, and its maker never sees a merchant's password or copies a token by hand. API design §4 fixed OAuth 2.0 with the authorization code and PKCE. Open were: who owns an app, where its tokens live, how long they last, what it may never do, how it is told of events, and how its pages can stand inside the admin.

## Decision

**An app belongs to an organization**, and its owners and admins manage it. Two kinds:

- A **custom** app is for one store of the organization, for good. It needs the plan's `api.access`, as tokens do.
- A **partner** app may be installed in many stores. Its organization has a partner profile. Until it is listed (P8-WP5) it can be installed only in stores of its own organization, so that nobody can send merchants to an app nobody has looked at.

**What an app may do is the smallest of three sets:** what it asks for, what the person who installs it may do themselves, and what programs may do at all (`API_TOKEN_PERMISSIONS`). A later version that asks for more gets nothing more until somebody agrees again.

**An installation is data of the store.** Grants, codes and tokens are tenant tables under row-level security. The token endpoint is the one place that is not told the store, so codes and refresh tokens carry the store's identifier in front of their secret. It is no secret, and a wrong one finds nothing.

**Tokens.** The code works once, for a minute, with PKCE `S256` and the exact redirect address. An access token lasts an hour. A refresh token lasts 90 days from its last use and is replaced on every use. The one before still answers for two minutes, for an app that did not get the reply; after that its use means that somebody copied it, and every token of the installation ends. All are stored as hashes, and the database is asked on every request, so uninstalling counts at once.

**One client secret signs everything between us and the app**: the token endpoint, its webhooks (as `SB-Signature`, ADR-026's sibling in API design §11.3) and the session tokens of its pages. It is therefore sealed, not hashed. A rotation overlaps as with API tokens.

**An app declares its events** (one address, topics) in its definition. The subscription exists while the app is installed and only for topics whose data it may read. `app.uninstalled` is the last delivery.

**Embedded pages** are the app's own site in a frame of the admin. They get no access to the admin: they talk through messages (`@sb/contracts/app-bridge`), each checked for its window and origin on both sides. To know who is there, a page asks the bridge for a session token: a JWT (`HS256`, client secret, one minute) that names the store, the person and the app. Only somebody who may do everything the app may do can open it, so an app is no way around a role.

**Development stores** are for partners: a trial without an end, at most ten, not counted against `stores.max`. They can never launch, so the storefront stays behind its password, and never take live payments.

## Alternatives considered

- **Apps in a control-plane table with all their tokens**, found without the store. One more place where stores meet, for the sake of a shorter token.
- **Signed access tokens (JWT)** cannot be ended at once.
- **Asymmetric session tokens with published keys.** Better when many parties verify; here it is one, which has a secret already, and it would be another key to run and rotate.
- **A server library for OAuth.** We need one grant and one client kind; the parts are the token storage and the consent, which a library leaves to us anyway.

## Consequences

- The token endpoint speaks the errors of RFC 6749 (`error`, `error_description`), beside our problem details, so that ordinary client libraries work.
- Apps without a secret of their own (mobile, browser-only) are not possible yet.
- An app sees data of customers. The merchant is told so on the consent screen when it asks for `customers:*` or `orders:*`.

**Revisit when** an app has to act for the person who uses it, not for the store.
