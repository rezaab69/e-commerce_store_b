# ADR-023 — Staging runs on one Linux server, deployed by the pipeline with Docker Compose

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** repository owner

## Context

P0-WP8 needs a staging environment, and decisions D3 (cloud and region) and D4 (domains) had to be settled first. The baseline ([ADR-015](0001-foundational-decisions.md), [infrastructure §4](../architecture/08-infrastructure-and-operations.md#4-production-topology)) assumed managed services on AWS with Cloudflare at the edge, described with OpenTofu or Terraform. The decision of 2026-11-22 says that for now the platform must not depend on AWS, Cloudflare or a similar hosted service. Staging has to look like production in what matters: the same images, two registrable domains, real certificates, deployments without a person, and a rollback that works.

## Decision

Staging is **one Linux server** of about 4 processors and 8 GB of memory, rented from any provider and used for nothing else. Everything on it comes from the repository (`infra/staging/`).

- **Infrastructure as code** is a script that prepares an empty server (`provision.sh`) and Docker Compose files with pinned images. There is no Terraform: there is no provider's API to describe. The server and the DNS records are ordered by hand, once.
- **Two projects of containers.** The platform (edge, PostgreSQL, Valkey, Meilisearch, RustFS, imgproxy, monitoring) keeps running. The application runs in one of two slots. A release starts in the free slot, must stay healthy, and only then does the edge move to it. If the check after the switch fails, which includes a purchase, the edge moves back to the release that never stopped.
- **Caddy is the edge.** It gets certificates itself. Stores' addresses get theirs on the first visit, only for stores that exist, so no DNS provider's API is needed for a wildcard certificate.
- **GitHub Actions deploys every merge** to `main`. It pushes images to GitHub's container registry and signs in to the server with a key that can run one command: `deploy <commit>`. The server reads the images with the job's own token, which expires with the job.
- **Secrets are made on the server** and never leave it. They are files that only root reads; each process gets only its own. GitHub holds only the deploy key.
- **Two registered domains** (D4): one for the admin and the API, one for stores, as [ADR-013](0001-foundational-decisions.md) requires. Their names are settings.

## Alternatives considered

- **AWS and Cloudflare**, the baseline. Ruled out for now by the decision of 2026-11-22.
- **The server that runs the live site.** It has 2 processors and is nearly full. A load test, or a mistake, would take the live site down.
- **Kubernetes** on the server. It rolls out and rolls back by itself, but its own parts need the memory of a slot and the knowledge of an operator, for one server.
- **A rolling update of single containers.** Between the first and the last, a storefront could talk to an API of another release, and a failure would be found with shoppers already on it.
- **Pulling releases from the server** (a poller or a runner on it). It needs a lasting credential for the registry or the repository on the server.
- **Secrets in a hosted or self-hosted secret manager.** With one server, whoever is root there reads them either way.

## Consequences

- Any provider will do, and moving is `provision.sh`, a restore and a change of DNS.
- **One server has no standby.** Losing it means restoring from the copy elsewhere, if `BACKUP_COPY_TO` is set. The objectives for losing a server (NFR-AVAIL-02) are not met by this and are not asked of staging. Production needs its own decision.
- Deployments cost the memory of two releases for a few minutes.
- A new version of a data service restarts it for some seconds, and a rollback of the application does not undo it.
- There is no CDN, so the part of NFR-PERF-02 about answers from the edge stays unmeasured.
- Certificates of stores count towards the certificate authority's weekly limit per registered domain. That is no concern for staging; with many stores it needs a wildcard certificate or the entry in the Public Suffix List (P5-WP7).

**Revisit when** production is planned (before M2), when a hosted provider is allowed, or when one server no longer carries the load tests.
