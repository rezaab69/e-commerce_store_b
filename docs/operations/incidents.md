# Runbook — Incidents

> **Status:** Baseline v1.0 · **Date:** 2026-12-27 · **Related:** [Security §14–16](../architecture/07-security-and-compliance.md) · [Infrastructure §9, §12](../architecture/08-infrastructure-and-operations.md) · [Staging server](staging.md) · [Platform operations CLI](platform-cli.md) · [Payment anomalies](payment-anomalies.md)

What to do when something goes wrong that a restart does not end. `storebuilder …` is the server's command; elsewhere it is `pnpm …` with the environment of the API.

## How an incident is handled

| Severity | Is | Who acts |
| --- | --- | --- |
| 1 | Shoppers cannot buy, data of a store was seen by another, money went wrong, an attacker is inside | At once, at any hour; all the time until it is contained |
| 2 | A part does not work for many, and there is no way around it | At once in the day, within an hour at night |
| 3 | Anything smaller | The next working day |

1. **One person leads.** Who notices leads until they hand over, and says so. The lead decides and writes; others do.
2. **Keep a log** from the first minute: the time in UTC, what was seen, what was done, by whom. It is the evidence and the basis of the review.
3. **Contain first, explain later.** Every step under *Contain* can be undone. Do not wait to be certain.
4. **Preserve before cleaning.** Copy logs before a restart removes them: `sudo storebuilder logs api > incident-api.log`. Never delete rows of `audit_logs`; nobody's role allows it.
5. **Tell people.** Merchants who are affected hear it from us before they ask: what happened, what it means to them, what they should do, when we write again. For severity 1 and 2 the status page says it too.
6. **Review** within five working days, without blame: what happened, why it was possible, why it was not noticed sooner, and what changes, each with a name and a date.

**When personal data was seen, changed or lost by somebody who should not:** the clock starts when we know of it. Merchants, who are its controllers, hear it from us **within 48 hours** (our data-processing agreement); the authority within 72 where the GDPR applies. Write down: whose data, which fields ([data map](../compliance/data-map.md)), how many people and stores, from when to when, what we did. If in doubt, ask counsel the same day; do not wait for the review.

## Leaked credential

Something secret was seen where it should not be: in a log, a repository, a message, a laptop that is gone.

1. **Replace it now**, before asking who used it. How, for each of them, is in [Leaked secret](staging.md#leaked-secret). By what it opens:

   | Secret | Whoever has it can | Contain |
   | --- | --- | --- |
   | `CREDENTIAL_KEYS` | Nothing alone. With a copy of the database, read merchants' payment credentials and authenticator secrets | New key in front; then tell every merchant with a payment provider to renew its credentials there |
   | A database password | Read and change everything it may; `sb_system` sees every store | New password, `sudo storebuilder restart`; only the private network reaches the database, so ask how somebody was there |
   | `STOREFRONT_SERVICE_KEYS` | Call the Storefront API as the storefront: published content, carts it knows the token of | New key in front, restart, remove the old one, restart |
   | `PREVIEW_TOKEN_KEYS` | See drafts of themes | The same |
   | `STORAGE_SECRET_KEY` | Read and change every file of every store, exports included | New value, restart; look at the storage's log |
   | The deploy key | Deploy a release that was published | New key, `provision.sh --deploy-key` |
   | `BILLING_ZARINPAL_MERCHANT_ID` | Make payments *to* us in our name | Ask Zarinpal for a new one |
   | `OIDC_CLIENT_SECRET` | Pretend to be our admin towards the provider | New secret at the provider |
   | A merchant's provider credentials | Act at their provider | The merchant renews them there and enters the new ones |

2. **Was it used?** The audit log (`console → Audit log`), the logs of the time since it leaked, the storage's and the relay's own logs.
3. **Where it leaked from:** remove it there, and assume that it was copied. A secret in the history of a repository stays leaked however the history is rewritten.

## Data of one store seen by another

Severity 1, also when it is one row and one person says so.

1. **Ask for** the address they were on, the time, a picture of the screen, and which store they are in.
2. **Contain.** If it can be seen again now, take the part out of service: a feature flag (`storebuilder flags set …`), or [roll back](staging.md#roll-back) if it began with a release. If it is the storefront's shared cache, empty it:

   ```bash
   sudo docker exec sb-platform-valkey-1 sh -c 'export REDISCLI_AUTH=$(sed -n "s/^requirepass //p" /etc/valkey/valkey.conf | tr -d "\""); valkey-cli --scan --pattern "sfc:*" | xargs -r -n 100 valkey-cli unlink'
   ```
3. **Which layer failed?** The contract's permission, `TenantRepository`, row-level security, the cache's key, or a file's address. The request's identifier (`x-request-id`, on every answer and error page) leads to its trace and its logs, which name the store.
4. **How far?** Search the logs for the same route since the release that began it. Assume the worst where they do not say.
5. **Before it goes back:** a test in the isolation suite that fails without the correction.

## Something is wrong with payments

[Payment anomalies](payment-anomalies.md). It becomes an incident when money went to the wrong place, an order exists without its payment, or a merchant's credentials were used by somebody else.

## Account of platform staff taken over

1. **Take the role away:** `storebuilder platform staff revoke <email>`. Its sessions in the console end at once, and with them every visit to a store.
2. **End its sessions everywhere:** reset the password through “Forgot password” with the owner of the mailbox, or if the mailbox is taken over too, leave the account without a role.
3. **What was done:** the console's audit log, filtered by the person. Visits are in it with their reason and whether they could change things. Look for changed plans, flags, themes, stores suspended or reopened, and set right what should not be.
4. **Tell the merchants** whose stores were visited in that time.
5. **How:** a second factor is required of all staff, so a code was given away, or a device is in other hands. Every other account on that device is taken over as well until shown otherwise.

## Account of a merchant taken over

1. **The merchant writes from another address**, usually. Check who they are before anything else: their billing details and the number of a recent invoice, never what the profile shows.
2. **Suspend the store** if orders or payouts are at risk: `storebuilder platform stores set-status <store> suspended --reason "…"`.
3. **Reset the password** (“Forgot password”), which ends every session. A lost second factor: `platform accounts reset-mfa` ([runbook](platform-cli.md)).
4. **Look at the store's audit log** together: payment methods, domains, staff that were added, exports. **Payment methods first**: money goes there.
5. The provider's credentials count as leaked. Personal data was seen: see above.

## A flood of requests

Signs: `RequestsFail` or `ServiceDown` fires, the edge's request rate is many times that of the hour before, the processors are busy.

1. **A sale or an attack?** `sudo storebuilder logs edge | tail -5000`, then count hosts, paths, addresses and agents. Many addresses that open products and carts of one store are shoppers. Few paths, one agent, no assets and no cookies are not.
2. **What holds already:** the API's limits per person, address and store; the storefront's limit for starting checkouts; answers from the shared cache, also while the API is away; two bulk jobs per store.
3. **Shoppers:** let them. More memory and processors at the provider is one restart. `pnpm load:storefront` has the numbers of what one server serves.
4. **An attack from some addresses:** block them at the server, which costs least:

   ```bash
   sudo nft add table inet blocked
   sudo nft add chain inet blocked input '{ type filter hook input priority -10; }'
   sudo nft add rule inet blocked input ip saddr <address or network> drop
   sudo nft delete table inet blocked   # to end it
   ```

5. **On one store:** suspending it takes it offline for everybody; do that only when the others suffer, and tell the merchant.
6. **From many addresses, or more than the line carries:** the server cannot help itself. Ask the hosting provider to filter it upstream; have their emergency number at hand before it happens. A service that takes traffic in front of the platform would need a decision that replaces that of 2026-11-22.
7. **On passwords:** sign-in attempts are limited by address and by account. Look at the sign-in history for successes from the same addresses, and reset those accounts.

## A request from an authority

Only in writing, only through whoever leads the company, never on the telephone. Check that it is real and what law it names, give no more than it asks for, write it down (date, authority, what was asked, what was given, by whom), and tell the merchant unless the law forbids it.
