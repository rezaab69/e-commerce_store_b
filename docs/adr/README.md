# Architecture Decision Records

> **Status:** Baseline v1.0 · **Date:** 2026-11-15

An architecture decision record (ADR) captures one significant decision: the situation that forced it, what was decided, what else was considered, and what follows from it. ADRs exist so that nobody has to guess why the system is the way it is — and so that a decision is changed deliberately rather than eroded.

## When to write one

Write an ADR **before implementing** a decision that is hard or expensive to reverse:

- a change to module boundaries, tenancy, data ownership or a public contract;
- choosing, replacing or removing a core technology;
- a security- or compliance-relevant trade-off;
- anything that contradicts an existing ADR.

Do not write one for choices that are local, cheap to change, or already covered by the engineering standards.

## Process

1. Copy the template below into `docs/adr/NNNN-short-title.md`, using the next free number.
2. Status starts as **Proposed**. Discuss it in the pull request that introduces it.
3. When agreed it becomes **Accepted**, and the documents it affects are updated in the same change.
4. An ADR is never rewritten after acceptance. To change a decision, write a new ADR that **supersedes** the old one, and mark the old one **Superseded by ADR-NNN**.

## Index

The decisions made at the inception of the project are recorded together in [0001 — Foundational decisions](0001-foundational-decisions.md). They are **accepted as the baseline** and remain open to challenge until P0-WP1 starts; after that, changing one requires a superseding ADR.

| ADR | Decision | Status |
| --- | --- | --- |
| ADR-001 | Modular monolith in TypeScript | Accepted (baseline) |
| ADR-002 | Shared database with a tenant key and row-level security | Accepted (baseline) |
| ADR-003 | Build the commerce core in-house | Accepted (baseline) |
| ADR-004 | PostgreSQL as the only system of record; Drizzle with SQL migrations | Accepted (baseline) |
| ADR-005 | API-first REST with contracts in code | Accepted (baseline) |
| ADR-006 | Schema-driven React themes on a multi-tenant runtime; section-based editor | Accepted (baseline) |
| ADR-007 | Identity built in-house, with two realms | Accepted (baseline) |
| ADR-008 | Payments through a provider port, merchant-owned accounts, hosted fields | Accepted (baseline) |
| ADR-009 | Transactional outbox with queues on Valkey | Accepted (baseline) |
| ADR-010 | Dedicated search engine for the storefront; PostgreSQL for the admin | Accepted (baseline) |
| ADR-011 | UUIDv7 identifiers exposed as TypeIDs; money as integer minor units | Accepted (baseline) |
| ADR-012 | The admin is a static single-page app | Accepted (baseline) |
| ADR-013 | Custom domains through an edge provider behind a port; stores on a separate domain | Accepted (baseline) |
| ADR-014 | The cart is the checkout aggregate | Accepted (baseline) |
| ADR-015 | Managed cloud services, portable through ports | Accepted (baseline) |
| ADR-016 | One repository, trunk-based development | Accepted (baseline) |
| ADR-017 | Analytics on PostgreSQL first | Accepted (baseline) |
| ADR-018 | Checkout, order status and account pages are first-party | Accepted (baseline) |
| ADR-019 | TypeScript pinned to 6.0.x | Accepted (baseline) |
| [ADR-020](0020-storefront-api-module.md) | The Storefront API is a module of its own, above the modules it reads | Accepted |
| [ADR-021](0021-zarinpal-reference-gateway.md) | Zarinpal, a redirect gateway, is the reference payment provider | Accepted |
| [ADR-022](0022-email-over-any-smtp-relay.md) | Email goes out over any SMTP relay, and bounces come back by email | Accepted |
| [ADR-023](0023-staging-on-one-linux-server.md) | Staging runs on one Linux server, deployed by the pipeline with Docker Compose | Accepted |
| [ADR-024](0024-zibal-second-gateway.md) | Zibal is the second payment gateway, in the mode that returns money nobody took | Accepted |
| [ADR-025](0025-platform-keeps-subscriptions.md) | The platform keeps its own subscriptions, and each period is an invoice paid at the bank | Accepted |

Decisions already scheduled for the future:

| Decision | When | Where |
| --- | --- | --- |
| Drag-and-drop library for the editor | P5-WP2 | Recorded in the tech-stack document |
| Execution model for third-party themes | P8-WP4 | New ADR |

## Template

```markdown
# ADR-NNN — Title stating the decision

- **Status:** Proposed | Accepted | Superseded by ADR-NNN
- **Date:** YYYY-MM-DD
- **Deciders:** names or roles

## Context
The situation and the forces at play: requirements, constraints, what makes this hard.

## Decision
What we will do, stated in one or two sentences, then the necessary detail.

## Alternatives considered
Each option with the reason it was not chosen.

## Consequences
What becomes easier, what becomes harder, what we must now do or watch.

## Revisit when
The observable condition that should reopen this decision.
```
