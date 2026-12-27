# ADR-022 — Email goes out over any SMTP relay, and bounces come back by email

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** repository owner

## Context

Decision D8 ([product vision §11](../product/01-product-vision-and-scope.md)) had to be settled before P4-WP10: which provider sends the emails of stores, and how the platform learns that one came back. The plan assumed one transactional email service with an API and webhooks. The decision of 2026-11-22 says that for now the platform must not depend on AWS, Cloudflare or a similar hosted service. The SMTP adapter of P1-WP1 was already there.

## Decision

There is no email vendor. The production adapter of `EmailProvider` is SMTP, to the operator's own mail server or to any provider's SMTP login, named by `SMTP_URL`.

- **An address that the server refuses** while it takes the email is known at once: a permanent answer (5xx) to the recipient or the message is `failed` and never asked again. Everything else is tried again.
- **What comes back later** arrives as email, in the standard formats: delivery status notifications (RFC 3464) and feedback reports (RFC 5965). `BOUNCE_ADDRESS` is the envelope's sender, and the worker reads that mailbox over IMAP every five minutes (`BOUNCE_MAILBOX_URL`).
- **The `Message-ID` names the email** (store and message), and a report quotes it. No other matching is attempted. A report that names no email of the platform is left in the mailbox, marked as read, for a person.
- **Both settings are optional.** Without them only refusals are known.

## Alternatives considered

- **A transactional email service** (Amazon SES, Postmark, Resend and others). Faster feedback by webhook and a managed reputation, but a hosted dependency, which the decision of 2026-11-22 rules out for now, and not every one serves merchants in Iran.
- **Running a mail server as part of the platform.** Deliverability is a job of its own. An operator who has a mail server can use it through the same setting.
- **A return address per email** (VERP). Works even when a report leaves out the original's headers, but needs a mail server that accepts any address at the domain.

## Consequences

- A deployment works with any mail server, and changing it is a change of settings.
- Reputation, SPF, DKIM and DMARC of the sending domain are the operator's work ([infrastructure §4](../architecture/08-infrastructure-and-operations.md#4-production-topology)).
- Bounces are known within minutes, not seconds, and only as far as other servers send standard reports. Many large mailbox providers send complaints only to registered senders.
- A bounce or complaint is recorded on the email. A bounce stops nothing; whoever complained gets no more marketing from the store (P7-WP8).
- New dependency: `imapflow` (MIT).

**Revisit when** a hosted provider is allowed or email volume makes reputation a daily concern: it needs another adapter, and a webhook route beside the mailbox, not a new model.
