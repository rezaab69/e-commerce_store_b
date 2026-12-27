# Runbook — Email delivery

> **Status:** Baseline v1.0 · **Date:** 2026-12-27 · **Related:** [ADR-022](../adr/0022-email-over-any-smtp-relay.md) · [Commerce flows §13](../architecture/06-commerce-flows.md) · [Security §14](../architecture/07-security-and-compliance.md)

How the emails of the platform and of its stores reach an inbox, and what to do when they do not. Every email goes out through one SMTP relay (`SMTP_URL`), from the platform's address (`EMAIL_FROM`) or, once a merchant has proven it, from theirs.

## DNS records of the platform

On the domain of `EMAIL_FROM`, and once for the domain of `BOUNCE_ADDRESS` if it is another. Without them large mailbox providers refuse the email or put it into spam.

| Record | Name | Value |
| --- | --- | --- |
| SPF (TXT) | the domain | `v=spf1 include:<the relay's domain> -all`, or `ip4:<address>` for a mail server of your own. One SPF record per name |
| DKIM (TXT or CNAME) | what the relay says | What the relay says. **The relay signs** the platform's own email |
| DMARC (TXT) | `_dmarc.<domain>` | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>` for the first two weeks, then `p=quarantine`, then `p=reject` |
| MX | the domain of `BOUNCE_ADDRESS` | The mail server of the mailbox in `BOUNCE_MAILBOX_URL` |
| PTR | the address of a mail server of your own | Its name, which must lead back to the address |

Before moving DMARC on, read a week of its reports: every source in them that is ours has to pass.

**Check** with `dig +short TXT <domain>` and `dig +short TXT _dmarc.<domain>`, then send a test email from **Settings → Notifications** to a mailbox at a large provider and look at its *original*: SPF, DKIM and DMARC say `pass`.

**Volume.** A new address or domain is trusted slowly. Begin with hundreds a day and at most double it every few days.

## Merchants' own addresses

**Settings → Notifications → Your own address** (NTF-003). The merchant creates one TXT record, the public half of a DKIM key that the platform made for the store. The worker looks for it, every minute at first; from then on the platform signs the store's emails to shoppers with it, and they come from the merchant's address. The envelope stays `BOUNCE_ADDRESS`, so nothing changes about bounces, and no SPF record is asked of the merchant.

- **The relay must let us use other senders.** Many need the domains to be allowed first, or refuse with `550` or `553` to `MAIL FROM` or `From`. Ask before you choose a relay. An email that a relay refuses because of the merchant's address is `failed` in the store's log with the relay's words.
- **A record that disappears:** after six hours the store's emails come from the platform's address again, and the page says why. Nothing is lost.
- **“It does not verify”:** `dig +short TXT <name>`. Usual causes: the domain was appended twice (`….brand.com.brand.com`), the value was cut, or a proxy of the DNS provider changed it.

## Many emails come back

`EmailComesBack` · ticket. More than a tenth of a day's emails were refused or returned.

1. `sudo storebuilder logs worker`, and the errors in the log of a store: the mail servers say why.
2. By cause:
   - *`5.7.x`, “blocked”, “reputation”, a list's name*: our address is on a blocklist. Find what was sent ([below](#people-call-our-email-spam)), stop it, then ask the list to take us off. Asking before stopping makes it worse.
   - *`5.1.1` at one store*: it imported old addresses. Talk to the merchant.
   - *`SPF`, `DKIM`, `DMARC` fail*: a record above changed, or the relay changed its addresses.
   - *Everything, at once*: the relay. Its status page, then its support.

## People call our email spam

`EmailComplaints` · ticket. Mailbox providers expect fewer than 1 complaint per 1,000 emails, and refuse a sender beyond 3.

1. The store with the most is in the console's abuse queue, filed as a signal, when it stands out.
2. A complaint ends that person's marketing emails from the store by itself. Look at whether the store writes to people who never asked: its customer imports, and its abandoned-checkout reminders.
3. Decide in the queue: write to the merchant, or suspend the store when they go on.

## No email goes out

The worker's queue `email` waits ([JobsWait](staging.md#jobs-wait)). Emails are tried again for an hour and a half, then `failed`. While the relay is away, shoppers cannot sign in by code and new merchants cannot verify their address; orders and payments go on. Another relay is a change of `SMTP_URL` and a restart; its SPF record must be there before.
