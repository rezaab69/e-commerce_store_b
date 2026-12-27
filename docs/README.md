# StoreBuilder Documentation

> **Status:** Baseline v1.0 · **Date:** 2026-11-15
> "StoreBuilder" is a working title. Renaming is a find-and-replace on the name and the `@sb/` package scope.

This folder is the single source of truth for **what** we are building, **how** it is designed, and **in what order** it gets built. Code follows these documents. When code and documents disagree, one of them is wrong and is fixed in the same change.

## Start here

| I want to… | Read |
| --- | --- |
| Understand the product, who it is for, and what v1 includes | [Product vision & scope](product/01-product-vision-and-scope.md) |
| Know exactly what the system must do | [Functional requirements](product/02-functional-requirements.md) · [Non-functional requirements](product/03-non-functional-requirements.md) |
| See navigation, screens and key journeys | [UX & information architecture](product/04-ux-and-information-architecture.md) |
| Understand the system design | [System architecture](architecture/01-system-architecture.md) |
| Know which technologies we use and why | [Tech stack](architecture/02-tech-stack.md) · [Decision records](adr/README.md) |
| See the plan and its gates | [Roadmap](delivery/01-roadmap.md) |
| **Know what to build next** | [Implementation checklist](delivery/02-implementation-checklist.md) |

## Document map

| Document | Answers | Changes when |
| --- | --- | --- |
| **Product** | | |
| [01 Product vision & scope](product/01-product-vision-and-scope.md) | Why, for whom, what is in and out of v1, how success is measured, which decisions are still open | Strategy or scope changes |
| [02 Functional requirements](product/02-functional-requirements.md) | Every capability as a numbered, prioritized, phase-assigned requirement | A capability is added, cut or re-phased |
| [03 Non-functional requirements](product/03-non-functional-requirements.md) | Measurable targets for performance, scale, availability, security, privacy, accessibility | A target is re-negotiated |
| [04 UX & information architecture](product/04-ux-and-information-architecture.md) | Admin navigation, screen inventory, key journeys, layouts, design-system rules | Navigation or a core flow changes |
| **Architecture** | | |
| [01 System architecture](architecture/01-system-architecture.md) | Containers, modules, multi-tenancy, caching, async processing, integration ports, evolution path | A structural decision changes (requires an ADR) |
| [02 Tech stack](architecture/02-tech-stack.md) | Chosen technologies, pinned versions, compatibility constraints | A dependency is added, replaced or upgraded by a major version |
| [03 Data model](architecture/03-data-model.md) | Conventions, entities, tables, tenancy and integrity rules | A table or convention changes |
| [04 API design](architecture/04-api-design.md) | API surfaces, conventions, endpoint catalog, events and webhooks | An endpoint or convention changes |
| [05 Storefront & theme engine](architecture/05-storefront-and-theme-engine.md) | Theme model, rendering pipeline, caching, visual editor architecture | The theme contract or editor protocol changes |
| [06 Commerce flows](architecture/06-commerce-flows.md) | Totals calculation, cart → checkout → order, payments, inventory, state machines | A money- or order-affecting rule changes |
| [07 Security & compliance](architecture/07-security-and-compliance.md) | Threat model, authentication, authorization, tenant isolation, PCI and privacy scope | A control or obligation changes |
| [08 Infrastructure & operations](architecture/08-infrastructure-and-operations.md) | Environments, deployment, observability, backups, scaling, runbooks | The platform or an SLO changes |
| **Engineering** | | |
| [01 Engineering standards](engineering/01-engineering-standards.md) | Repository layout, conventions, workflows, Definition of Done | A team convention changes |
| [02 Testing strategy](engineering/02-testing-strategy.md) | Test levels, tools, coverage targets, mandatory suites | A quality gate changes |
| [03 Delivery pipeline](engineering/03-delivery-pipeline.md) | The checks of every pull request and how to run them locally, policies and exceptions, dependency updates, branch protection, container images | A check, a policy or the branch protection changes |
| [04 Adding a payment provider](engineering/04-payment-adapters.md) | The questions, the port, the registration and the conformance suite of a new gateway | The `PaymentProvider` port or its suite changes |
| **Operations** | | |
| [Data map](compliance/data-map.md) · [Sub-processors](compliance/sub-processors.md) · [PCI evidence](compliance/pci-evidence.md) · [Accessibility statement](compliance/accessibility-statement.md) | What personal data is kept, why and how long; who else receives it; why no card data reaches the platform; what is still to be reviewed by people | A column with personal data, a provider or a payment page changes |
| [Least-privilege review](compliance/access-review.md) · [Disclosure policy](compliance/disclosure-policy.md) | Who and what may do how much, read from the running system; how others report a weakness and what they can expect | A role, a service or a pipeline is added; twice a year |
| [Incidents](operations/incidents.md) · [Email delivery](operations/email-delivery.md) | What to do about a leak, an exposure between stores, a taken-over account, a flood of requests; DNS records of email, returned emails and complaints | After an incident; an email relay changes |
| [Platform operations CLI](operations/platform-cli.md) | How staff find stores, suspend and reinstate them, and manage platform staff with `pnpm platform`; the demo data of `pnpm db:seed` | A command or an operational procedure changes |
| **Delivery** | | |
| [01 Roadmap](delivery/01-roadmap.md) | Phases, milestones, exit criteria, dependencies | A phase is re-scoped or re-ordered |
| [02 Implementation checklist](delivery/02-implementation-checklist.md) | Every work package and task, with verification steps and progress | Continuously, as work is completed |
| [03 Risk register](delivery/03-risk-register.md) | Known risks, mitigations, triggers | Reviewed at every phase gate |
| **Decisions** | | |
| [ADR index](adr/README.md) · [Foundational decisions](adr/0001-foundational-decisions.md) | Why the architecture is the way it is, and what would make us revisit it | A significant decision is made or reversed |
| [Glossary](glossary.md) | Shared vocabulary | A new term enters the project |

## Driving implementation from these documents

The project is built one **work package (WP)** at a time. A work package is a reviewable unit of work with a goal, a task list, and verification steps. The full protocol is at the top of the [implementation checklist](delivery/02-implementation-checklist.md); in short:

1. Take the first unchecked work package whose dependencies are complete (or the one explicitly requested).
2. Read the specification sections it links to before writing code.
3. Implement it to the [engineering standards](engineering/01-engineering-standards.md), tests included.
4. Run its **Verify** steps and record the real result.
5. Tick the tasks, update the progress table, and update any document the implementation changed.

Typical requests for an implementation session:

- "Start **P0-WP1**." — begin a specific work package
- "Continue with the next work package." — follow the checklist order
- "Review Phase 1 against its exit criteria." — run a phase gate
- "We need to change X; update the docs and ADRs first." — change the plan before the code

## Identifier conventions

| Kind | Format | Example | Defined in |
| --- | --- | --- | --- |
| Functional requirement | `AREA-NNN` | `CAT-002` | Functional requirements |
| Non-functional requirement | `NFR-AREA-NN` | `NFR-PERF-01` | Non-functional requirements |
| Decision record | `ADR-NNN` | `ADR-002` | ADR folder |
| Phase / milestone | `P0…P9` / `M0…M4` | `P4`, `M1` | Roadmap |
| Work package / task | `P{phase}-WP{n}` / `P{phase}.{wp}.{n}` | `P2-WP3`, `P2.3.4` | Implementation checklist |
| Risk | `R-NN` | `R-03` | Risk register |

Priorities use MoSCoW relative to general availability (GA): **M** must, **S** should, **C** could, **W** won't in v1.

## Decisions waiting for the product owner

The baseline assumes sensible defaults so that work can start immediately. The decisions below change adapters and content, not the architecture, but each has a "needed by" phase. They are listed with their defaults in [Product vision §11](product/01-product-vision-and-scope.md#11-assumptions-and-open-decisions): launch market and languages, launch payment gateway, hosting and data residency, brand and domains, pricing, and the merchant-of-record model.

## Keeping the documents alive

- A change to behavior, API, schema or architecture updates the affected document **in the same change** as the code.
- A decision that is expensive to reverse gets an ADR before implementation starts.
- Requirements are never deleted; they are re-prioritized or marked **W** with a reason, so traceability is preserved.
- Each phase gate includes a documentation review (see [Roadmap §4](delivery/01-roadmap.md#4-milestones-and-gates)).
