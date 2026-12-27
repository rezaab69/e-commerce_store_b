# Least-privilege review

> **Status:** First review · **Date:** 2026-12-27 · **Next:** 2027-06, and whenever a role, a service or a pipeline is added · **Related:** [Security §5, §8](../architecture/07-security-and-compliance.md) · [Data model §1](../architecture/03-data-model.md)

Who and what can do how much, as read from the running database, the staging definition and the pipelines, not from what they were meant to be.

## The database

| Role | Who uses it | May | May not |
| --- | --- | --- | --- |
| `sb_runtime` | API, worker | Read and write rows of the open store (forced row-level security) and the control plane | Bypass row-level security, make or change tables, make partitions, drop anything |
| `sb_system` | The worker's system jobs, `storebuilder platform` | Read and write rows of every store (`BYPASSRLS`) | Change tables, make roles or databases. The API process never opens it; dependency rules keep it to `apps/api/src/system/` |
| `sb_migrator` | Migrations, during a deployment | Own the tables and functions | Superuser, make roles or databases |
| `postgres` | Backups and people on the server | Everything | Be reached from outside the server |

**What the runtime cannot do even to its own store's rows.** Read with `has_table_privilege` on 2026-12-27:

- Never change nor delete: audit logs of stores and of the platform, accepted legal documents, stock movements, order events, shipping and tax lines, refund lines and the ledger of payments (`transactions`), plan credits, visits of the analytics. Where a column has to change (an invoice's status, a refund's, the order that a payment turned out to belong to), the right is on that column. The one way around this is two functions of the migrator's that empty personal texts when a customer is erased (`tenant.erase_order_texts`, `tenant.erase_visit_links`); they delete no row and touch no amount.
- Never delete: users, organizations, stores, subscriptions, orders and their lines, fulfillments.
- Only read: platform staff, daily figures, the invoices' counters. `storebuilder platform staff` writes staff as `sb_system`.
- Nothing at all: the list of migrations.

## Services on the server

| Service | Rights | |
| --- | --- | --- |
| Application containers | A user without rights, no capabilities, `no-new-privileges`, limits on memory | ✓ |
| Data stores | On a network without a way out; no port is published | ✓ |
| Meilisearch | The application has a key for its own indexes and never the master key | ✓ |
| Object storage | One credential, for the API, the worker and imgproxy | **Finding 1** |
| Monitoring, Mailpit | On `127.0.0.1`, reached through SSH | ✓ |
| The user `deploy` | One command through `sudo`: deploy a commit that was published | ✓ |

## Pipelines

Every workflow reads the repository and nothing else unless a job says more: publishing images (`packages: write`), and Dependabot's merge of its own small updates (`contents` and `pull-requests: write`, for pull requests whose author is Dependabot). Actions are pinned to commits. The deploy key is a secret of the environment `staging`, which only `main` can use.

## People

| Role in the console | May |
| --- | --- |
| `support` | Look; visit a store to look, with a reason; write down a report of abuse; take a lost second factor off an account |
| `finance` | Credits, longer trials, exceptions to a plan; sees every version of the plans |
| `trust_safety` | The abuse queue, suspending and reinstating stores |
| `admin` | All of it, visits that change something, closing stores, plans, themes, flags |

A second factor is required of all of them. Granting a role needs access to the server.

## Findings

1. **Open, before launch:** imgproxy only reads files, and its credential also writes and deletes. Give it one of its own that reads the media bucket. The staging storage has a single credential; where production's storage has users and policies, make two.
2. **Open, before launch:** who has root on the server, access to the repository's settings and the relay's account has to be written down here by name, with at least two people for each.
3. **Corrected in this review:** an old `CREDENTIAL_KEYS` entry could never be taken away, since nothing sealed old secrets again. `storebuilder platform secrets rotate` does ([runbook](../operations/staging.md#leaked-secret)).
4. **Accepted:** `sb_system` can read every store, and the worker holds its password beside untrusted work (imports, images). Images are inspected and fetched through hardened code in the same process. Moving system jobs to a process of their own is the next step when the platform has more than one server.
