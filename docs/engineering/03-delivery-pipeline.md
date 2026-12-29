# Delivery Pipeline

> **Status:** Baseline v1.0 · **Date:** 2026-11-18 · **Related:** [Infrastructure §6](../architecture/08-infrastructure-and-operations.md#6-delivery-pipeline) · [Testing strategy §10](02-testing-strategy.md#10-gates) · [Engineering standards §8–9](01-engineering-standards.md#8-git-workflow)

How a change reaches `main`: the checks every pull request must pass, how to run each of them locally, what to do when one fails, and how the repository protects `main`. Built in P0-WP6; deployment to staging (§8) in P0-WP8.

## 1. Workflows

| Workflow | Runs on | Purpose |
| --- | --- | --- |
| [`ci.yml`](../../.github/workflows/ci.yml) | Every pull request, every push to `main` | Quality gates: lint, types, tests, build, budgets, API contract, end-to-end smoke tests, container images |
| [`security.yml`](../../.github/workflows/security.yml) | Every pull request, every push to `main`, and nightly at 02:23 UTC | Security gates: secrets, static analysis, dependency audit, licenses, workflow lint. Nightly because a new advisory or rule can fail code that has not changed |
| [`staging.yml`](../../.github/workflows/staging.yml) | Every push to `main`, and by hand | Publishes the images and deploys them to staging (§8). Does nothing until the variable `STAGING_HOST` is set |
| [`rehearsal.yml`](../../.github/workflows/rehearsal.yml) | Pull requests that change `infra/`, a Dockerfile or `tools/infra/`, and by hand | Rehearses a server on the runner (§8). Not a required check: most changes do not start it |
| [`dependabot-auto-merge.yml`](../../.github/workflows/dependabot-auto-merge.yml) | Pull requests opened by Dependabot | Approves minor and patch npm updates and turns on auto-merge (§5) |

A new push to a pull request cancels its runs in progress; runs on `main` always complete. Every job has a timeout, reads the repository with a read-only token and keeps no Git credentials in its checkout. Actions are pinned to a commit, images to a digest.

Turborepo replays the result of a task whose files did not change. A unit test that reads a file outside its package names that file under `inputs` in `turbo.json`; otherwise a change to the file does not run the test.

## 2. Checks

Each job is a required status check of `main` (§6). Its name below is the name GitHub shows.

| Check | What it runs | Locally | Blocks when |
| --- | --- | --- | --- |
| Lint and type check | ESLint, Prettier, dependency rules (module boundaries), unused code, `drizzle-kit check` and the migration lint; type checks | `pnpm lint` · `pnpm typecheck` | Any error |
| Unit tests and coverage | Every package's unit and component tests; the coverage table in the job summary | `pnpm test` · `pnpm coverage:report` | A test fails; a package is below one of its floors or declares none |
| Integration tests | Tests against PostgreSQL and Valkey containers; migrations applied to an empty database | `pnpm test:integration` | A test fails |
| Build, budgets and API contract | Builds every app; the admin's initial JavaScript against its budget; on pull requests, the OpenAPI documents and the themes' manifests against those of the base | `pnpm build` · `pnpm check:budgets` · `pnpm api:diff` · `pnpm themes:diff` | A build fails; a minor version of a theme takes something away that stores may use (storefront §13); the admin loads more than 300 kB of JavaScript (gzip) before rendering (NFR-PERF-05); a breaking API change (API design §9; a new response enumeration value is only a warning) |
| End-to-end smoke tests | `pnpm infra:up`, migrations, then the Playwright smoke tests with axe on a desktop and a mobile viewport, side by side in two jobs (`End-to-end (desktop)`, `(mobile)`), and the passkey tests in two more (`(firefox)`, `(webkit)`; P8-WP7); this check waits for all four | `pnpm test:e2e` | A test fails or axe reports a WCAG 2.2 AA violation |
| Container image (api, worker, storefront, admin, platform-admin, web) | Builds the image, starts it with only its documented settings, checks the user is not root and the process answers, and writes its software bill of materials (SPDX) | `docker build` (§7) | The build fails or the smoke test fails |
| Secret scan | gitleaks over the whole Git history | `pnpm security:secrets` | A finding not reviewed in `.gitleaksignore` |
| Static analysis | Semgrep's community rules for JavaScript, TypeScript, React, Node.js, Dockerfiles and workflows | `pnpm security:code` | Any finding |
| Dependency audit and licenses | `pnpm audit` against the policy; every installed package's license against the allow-list | `pnpm security:audit` · `pnpm security:licenses` | A high or critical advisory without a current exception; a license the policy does not permit |
| Workflow lint | actionlint (syntax, expressions, shellcheck) and zizmor (workflow security); shellcheck on the scripts of the staging server; then the alert rules, their tests and their runbooks, with promtool | `pnpm security:workflows` · `pnpm alerts:check` | Any finding |

The scanners run in containers pinned in [`tools/ci/scanners.Dockerfile`](../../tools/ci/scanners.Dockerfile), so the local and the pipeline versions are the same and only Docker is needed. On Windows the static analysis takes about fifteen minutes, because Docker Desktop reads the files slowly; in the pipeline it takes a few.

Target: the slowest check finishes within ten minutes of the push (infrastructure §6.1).

## 3. When a check fails

| Failure | Do |
| --- | --- |
| Coverage below a floor | Add tests. A floor is lowered only with a reason in the pull request, and never below [testing strategy §4](02-testing-strategy.md#4-coverage-targets) |
| Budget exceeded | Split the code that is not needed for the first render (a route, a dialog, a library) into a dynamically imported chunk |
| Breaking API change | Make the change additive. A breaking change needs a new major version of the surface, alongside the old one (API design §9). There is no override |
| Secret found | Treat the secret as leaked: revoke and replace it, then remove it from the history. A finding that is not a secret (an example key, a test input) is added to `.gitleaksignore` by fingerprint, with a comment saying why |
| Static-analysis finding | Fix it. A false positive is suppressed on its line with `// nosemgrep: <rule-id> -- <reason>`; the rule stays active everywhere else |
| High or critical advisory | Update the dependency. When no fix exists, or the vulnerable code cannot be reached, add an exception to `AUDIT_POLICY` in [`tools/ci/src/policy.ts`](../../tools/ci/src/policy.ts) with the reason and a review date at most 30 days ahead (NFR-SEC-08); it lapses on that date and blocks again |
| License not permitted | Replace the package, or add a reviewed exception to `LICENSE_POLICY` for exactly that package and license expression |
| Unreliable test | Quarantine and fix it as [testing strategy §9](02-testing-strategy.md#9-unreliable-tests) requires; do not re-run until it passes |

The policy file, the ignore files and the workflows have code owners (§6), so every exception is reviewed.

## 4. Policies

| Policy | Where | Rule |
| --- | --- | --- |
| Coverage floors | `test.coverage.thresholds` in each package's `vitest.config.ts` | Every package with tests declares a floor for lines, branches, functions and statements; `pnpm coverage:report` fails a package that declares none |
| Bundle budgets | `BUDGETS` in `tools/ci/src/policy.ts` | Admin initial JavaScript ≤ 300 kB gzip, measured from the Vite manifest: the entry and what it imports statically. The storefront's budgets arrive with P3-WP10 |
| Dependency audit | `AUDIT_POLICY` | High and critical block; moderate and low are listed in the job summary and in the nightly run. Exceptions name the advisory and the package, give a reason, and expire within 30 days |
| Licenses | `LICENSE_POLICY` | Permissive licenses, CC-BY-4.0 for data and MPL-2.0; no strong copyleft, source-available or non-commercial license. Exceptions name the package and its exact license expression, so a relicensed package is reviewed again |

## 5. Dependency updates

[Dependabot](../../.github/dependabot.yml) proposes updates every Monday. A release is proposed once it is seven days old: compromised releases are usually found and pulled within days, and the wait stays above pnpm's own one-day minimum, so pnpm installs every version Dependabot proposes.

| Ecosystem | Grouping | Merge |
| --- | --- | --- |
| npm (every `package.json` and the catalog) | Minor and patch in one pull request; each major on its own | Minor and patch: approved and auto-merged by the workflow once every check passes. Major: planned, with a note on breaking changes (tech stack §5) |
| GitHub Actions | All in one pull request | By a person: `.github/` has code owners |
| Docker images: application bases and the scanners | Minor and patch in one pull request | By a person |
| Docker Compose: the local services | One per image | By a person, recorded in tech stack §3 |

GitHub's dependency graph does not read pnpm 12's lockfile, so GitHub raises no Dependabot alerts for npm packages; the audit check and its nightly run cover them.

## 6. Branch protection

`main` is protected by two rulesets, kept as code in [`.github/rulesets/`](../../.github/rulesets/):

| Ruleset | Rules | Bypass |
| --- | --- | --- |
| `main: pull requests and checks` | No deletion, no force push, linear history; changes only through pull requests, merged by squash, with every conversation resolved; every check of §2 passes | Nobody |
| `main: review` | One approval, from a code owner when the change touches a path in [`CODEOWNERS`](../../.github/CODEOWNERS); a new push dismisses earlier approvals, and the last push must be approved by someone else | Repository administrators, through a pull request only |

The bypass of the review ruleset exists because GitHub does not let anyone approve their own pull request: while the repository has a single maintainer, that maintainer merges after the checks pass. **Remove the bypass when a second maintainer joins.** The checks cannot be bypassed by anyone.

### Applying the rulesets

In the repository's **Settings → Rules → Rulesets → New ruleset → Import a ruleset**, import each file; or, with the GitHub CLI:

```bash
gh api --method POST repos/<owner>/<repository>/rulesets --input .github/rulesets/main-checks.json
gh api --method POST repos/<owner>/<repository>/rulesets --input .github/rulesets/main-review.json
```

Then, under **Settings → General**: allow squash merging only, allow auto-merge, and delete head branches automatically; under **Settings → Actions → General**: allow GitHub Actions to create and approve pull requests, which the Dependabot workflow needs. A test in `tools/ci` fails when a workflow job and the required checks of `main-checks.json` disagree.

## 7. Container images

| Image | Dockerfile | Target | Starts |
| --- | --- | --- | --- |
| `api` | [`apps/api/Dockerfile`](../../apps/api/Dockerfile) | `api` | `node dist/main.js` on port 4000 |
| `worker` | `apps/api/Dockerfile` | `worker` | `node dist/worker.js` |
| `storefront` | [`apps/storefront/Dockerfile`](../../apps/storefront/Dockerfile) | `storefront` | Next.js's self-contained server on port 3000 |
| `admin` | [`apps/admin/Dockerfile`](../../apps/admin/Dockerfile) | `admin` | Caddy with the static files on port 8080, as user 1000. One build for every environment: `/config.js` answers the settings of the container's environment |
| `platform-admin` | [`apps/platform-admin/Dockerfile`](../../apps/platform-admin/Dockerfile) | `platform-admin` | The console, like `admin` |
| `web` | [`apps/web/Dockerfile`](../../apps/web/Dockerfile) | `web` | Next.js's self-contained server on port 3001 |
| `release` | [`infra/staging/Dockerfile`](../../infra/staging/Dockerfile) | `release` | Nothing: the scripts and compose files a server needs for this release |

```bash
docker build --file apps/api/Dockerfile --target api --tag storebuilder-api .
docker build --file apps/api/Dockerfile --target worker --tag storebuilder-worker .
docker build --file apps/storefront/Dockerfile --tag storebuilder-storefront .
docker build --file apps/admin/Dockerfile --tag storebuilder-admin .
docker build --file apps/platform-admin/Dockerfile --tag storebuilder-platform-admin .
docker build --file apps/web/Dockerfile --tag storebuilder-web .
docker build --file infra/staging/Dockerfile --tag storebuilder-release .
```

Each image is built in stages on Node.js 26 slim, pinned by digest; only the runtime stage ships. It runs as the unprivileged `node` user, its files belong to root, and it starts with `APP_ENV=production`, so it refuses to start without its addresses and credentials (`apps/*/.env.example`). The API image keeps the workspace layout, because Node.js runs the workspace packages' TypeScript and refuses to do so inside `node_modules`; it includes the database package and its migrations for the pre-deploy migration job (P0.8.2). The storefront image is Next.js's traced output (`output: 'standalone'`), started on `0.0.0.0`, which proxy rewrites need (tech stack §3.9).

The pipeline writes an SPDX bill of materials for each image as a workflow artifact. `staging.yml` pushes the images of `main` to GitHub's container registry, with the bill of materials and the provenance attached. Sizes on 2026-11-18: API and worker 510 MB, storefront 408 MB, of which the Node.js base image is 355 MB.

## 8. Deployment to staging

A merge to `main` starts [`staging.yml`](../../.github/workflows/staging.yml):

1. **Publish.** Builds the six images from the commit alone, without a cache, and pushes them as `ghcr.io/<owner>/storebuilder-<image>:<commit>`.
2. **Deploy.** Signs in to the server with a key that can run only `deploy <commit>`, and hands it the job's token, with which the server reads the images. The rest happens there: `infra/staging/bin/storebuilder` checks the settings, migrates, starts the release beside the live one, switches, checks, buys something, and switches back when that fails. Its output is the job's log; it holds no secret.

One deployment runs at a time; of the merges that arrive meanwhile only the newest is deployed. How to set up the server and GitHub, and what to do when a deployment fails, is in the [runbook](../operations/staging.md).

**Rehearsal.** `sudo infra/staging/rehearse.sh <images>` runs the same scripts and images on any machine with Docker, under names and ports of its own, with certificates of its own authority: two deployments, one that fails before the switch, one that fails after it, a rollback, a backup, a restore drill and a restore. The pipeline runs it for changes of what a server runs.
