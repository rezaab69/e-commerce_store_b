# Risk Register

> **Status:** Baseline v1.0 · **Date:** 2026-11-15 · **Related:** [Roadmap](01-roadmap.md) · [Security & compliance](../architecture/07-security-and-compliance.md)

Reviewed at every milestone gate and whenever an early-warning sign appears. **L** = likelihood, **I** = impact, each High, Medium or Low, assessed *before* mitigation.

## Top risks

| ID | Risk | L | I | Mitigation | Early warning | Most relevant |
| --- | --- | --- | --- | --- | --- | --- |
| **R-01** | **Scope grows beyond a shippable v1.** A store builder can absorb unlimited features. | H | H | MoSCoW priorities and explicit non-goals; phase gates; new ideas go to P9 epics unless they replace something; every work package traces to a requirement | Work packages gaining tasks mid-flight; phases overrunning their range without a gate decision | All; P6 |
| **R-02** | **One store reaches another store's data.** | M | H | Two independent isolation layers; composite foreign keys; generated isolation suite with a completeness gate; penetration test; cache and search keys always include the store | A tenant route missing from the suite; any use of the system role outside designated code | P1 onward |
| **R-03** | **Payment or order integrity defect** — double order, lost order, wrong total, oversold stock. | M | H | One totals engine; idempotent completion backed by a unique constraint; provider verification; atomic stock reservation; fault-injection tests; reconciliation job and alerts | Any reconciliation mismatch; totals computed outside the pricing package | P4 |
| **R-04** | **The visual editor is harder to build or to use than expected.** | H | H | Section-based model instead of free-form; theme model proven in P3 before the editor; the real storefront as preview; spikes for drag-and-drop and preview refresh; usability sessions with first-time merchants | Preview latency above budget; test users unable to finish J3 unaided | P3, P5 |
| **R-05** | **Storefront performance regresses** as themes, sections and scripts accumulate. | M | H | Budgets enforced in CI; themes restricted to SDK primitives; no third-party scripts in themes; real-user monitoring | Budget exceptions being requested; field Core Web Vitals trending down | P3, P5, P8 |
| **R-06** | **One store degrades the platform for others.** | M | M | Per-store rate limits and job concurrency caps; bounded queries; CDN caching; per-store metrics; noisy-neighbor tests | Queue age or database time dominated by a single store | P2, P4, P7 |
| **R-07** | **The launch market needs payment, shipping or tax capabilities decided too late.** | M | H | Ports for every provider; conformance kit; decisions D1 and D2 with deadlines on the roadmap; redirect-based payment flow designed in | D1 still open at the M1 gate (D2 decided 2026-12-22, ADR-021) | P4, P6 |
| **R-08** | **Dependence on one edge provider** for custom domains and certificates. | M | M | `DomainProvider` port; local fake; documented self-hosted alternative; staging uses the real flow early | Provider limits, pricing or policy changes | P5 |
| **R-09** | **Third-party themes or apps compromise stores or shoppers.** | M | H | Deferred to P8; themes may import only the SDK; execution model decided by ADR; review pipeline; consent categories for scripts; no third-party code on checkout | Pressure to open the platform before P8 controls exist | P8 |
| **R-10** | **The platform is used for fraud, phishing or spam.** | H | M | Bot-protected sign-up; verified email before launch; abuse signals and takedown workflow; per-store email limits; payment through the merchant's own provider | Spam complaints; brand-impersonation handles; disposable-email sign-ups | P7 |
| **R-11** | **The stack uses very recent major versions**; APIs differ from older knowledge and some tools lag. | H | M | Versions and constraints verified against the registry; TypeScript pinned to the supported line; in-house contract layer; "read current documentation first" rule; automated updates; ORM confined to one layer | Peer-dependency warnings; workarounds accumulating around a library | P0, P3 |
| **R-12** | **Regulatory gaps** — privacy, consent, consumer law, tax, invoicing, payment rules — in the launch market. | M | H | Legal review scheduled with deadlines; privacy and consent built in; retention automated; market-specific rules behind configuration and ports | Launch market chosen without legal input | P6, P7 |
| **R-13** | **Schema decisions that are costly to change at scale.** | M | M | Conventions fixed before the first table; expand-and-contract migrations; partitioning plan; large seeded store for query plans; data model reviewed at each gate | Migrations needing long locks; list queries missing their index | P2, P4 |
| **R-14** | **Transactional email does not reach inboxes.** | M | M | Dedicated sending domains with authentication; bounce and complaint handling; per-store limits; delivery monitoring | Rising bounce or complaint rates | P4, P7 |
| **R-15** | **Infrastructure cost outgrows revenue per store.** | M | M | Per-store cost metrics; cache-hit ratio as a tracked metric; fair-use limits tied to plans; non-production environments scaled down | Cost per active store rising between gates | P7 |
| **R-16** | **Knowledge concentrates in few people** — or in no one, when much is generated. | M | M | Specifications and ADRs as the source of truth; module READMEs; code-owner reviews; conventions enforced by tooling | Changes that only one person can review | All |
| **R-17** | **AI-assisted implementation drifts from the specification** — plausible code that does not match the documents, or checks reported without being run. | H | M | The checklist as plan of record; "read before writing"; tests first for domain logic; mandatory suites as gates; real verification output required; documents updated in the same change | Documents and code disagreeing at a gate review; tests weakened to pass | All |
| **R-18** | **Estimates prove optimistic.** | H | M | Ranges instead of dates; re-estimation after P1 from measured throughput; gates decide scope cuts explicitly; P4 before P5 when capacity is limited | P1 finishing beyond its range | All |

## Handling a risk

1. **Owner.** Each risk has an owner by the first gate after it is recorded.
2. **Trigger.** When an early-warning sign is observed, the owner raises it at once — not at the next gate.
3. **Response.** Mitigate further, accept with a recorded reason, or change the plan through the [roadmap change procedure](01-roadmap.md#9-changing-the-roadmap).
4. **Closure.** A risk is closed when its cause is gone, with a note on how.

New risks take the next number. Closed risks stay in the table, marked closed.
