# PCI DSS evidence

What shows that no card data reaches the platform (NFR-SEC-04, P7.6.5), for a self-assessment of the kind SAQ A. It is evidence, not an assessment: nobody qualified has reviewed it yet.

## 1. Scope

A shopper types a card on the page of the payment provider or of the bank, on their own domain. The platform sends an amount, a reference and an address to return to, and reads a status back. The same holds for merchants who pay for their plan (ADR-025). No page of the platform has a field for a card, and none frames one.

| Claim | Evidence |
| --- | --- |
| No page takes a card | Checkout: `apps/storefront`, script-light and answered with `default-src 'none'`; plan: Settings → Plan & billing. Both send the browser to the provider |
| No API takes a card | The contracts in `packages/contracts` have no field for one; bodies with unknown fields are refused or stripped |
| No table holds a card | [Data model](../architecture/03-data-model.md) §6; `tenant.transactions` keeps a reference, an amount and a status |
| What a provider answers is not kept whole | The adapters read the fields they need, and leave the masked number and its hash that Zarinpal and Zibal answer with |
| Merchants' credentials are sealed | `SecretBox`, one data key per configuration, wrapped by `CREDENTIAL_KEYS`; `payments.int.test.ts` searches logs, answers and tables for one |
| Adapters keep to this | `docs/engineering/04-payment-adapters.md` and the conformance suite every adapter passes |

## 2. Requirements that remain with a merchant's pages (SAQ A)

| Requirement | How it is met | Evidence |
| --- | --- | --- |
| 2 · no default passwords or settings | Secrets have no defaults outside development; the environment schemas refuse to start without them | `apps/api/src/env.ts`, `packages/db/src/env.ts` |
| 6.3 · known vulnerabilities, patches | Dependency audit, image scan and code scan on every pull request; Dependabot | `docs/engineering/03-delivery-pipeline.md`, `tools/ci/src/policy.ts` |
| 6.4.3 · scripts on payment pages are known and intact | One script of the platform's own, allowed by its hash; no other origin | The storefront's policy, tested end to end |
| 8 · each person their own account, strong authentication | Accounts per person, second factors, step-up before payment settings, roles | Security §5, P7-WP5 |
| 9.4 · media with card data | There is none | §1 |
| 11.3.2 · external scans by an approved vendor | **Open:** needs a vendor and a public staging | — |
| 11.6.1 · changes of payment pages are noticed | The policy refuses a changed script. The server fetches the live checkout each night and after every release, and compares its headers and scripts; the alert is `CheckoutPageChanged` ([runbook](../operations/staging.md)) | `tools/infra/src/deployed/checkout-page.test.ts` |
| 12.8, 12.9 · who is responsible for what | Terms and the data-processing agreement say it; [sub-processors](sub-processors.md) lists providers. **Open:** legal review | — |
| 12.10 · incidents | **Open:** the runbook of P7-WP10 | — |

## 3. For counsel

1. Whether the platform is a *service provider* under PCI DSS towards its merchants, since it hosts the page that sends shoppers to pay, and what it then owes them (an attestation, a responsibility matrix).
2. Which questionnaire the platform itself should fill in, and whether each merchant has to file one.
3. What Shaparak and the providers ask of a platform that hosts several merchants in Iran.
