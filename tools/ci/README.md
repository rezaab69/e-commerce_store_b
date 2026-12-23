# @sb/ci

The gates of the delivery pipeline that are more than a single command: coverage floors, bundle budgets, the dependency audit and license policy, the scanners, and the API contract diff. The workflows in `.github/workflows/` run them through root scripts, so every gate also runs on a developer's machine. How the pipeline fits together is in [delivery pipeline](../../docs/engineering/03-delivery-pipeline.md).

## Commands

| Command | Does | Needs |
| --- | --- | --- |
| `pnpm coverage:report` | Every package with tests against the coverage floors its `vitest.config.ts` declares; a Markdown table | `pnpm test` first |
| `pnpm check:budgets` | The admin's initial JavaScript, gzip, against `BUDGETS` | `pnpm build` first |
| `pnpm security:audit` | `pnpm audit` against `AUDIT_POLICY`: high and critical block unless a current exception covers them | Network access to the npm registry |
| `pnpm security:licenses` | Every installed package's license against `LICENSE_POLICY` | — |
| `pnpm security:secrets` | gitleaks over the whole Git history; reviewed findings in `.gitleaksignore` | Docker |
| `pnpm security:code` | Semgrep with the rulesets of `SEMGREP_RULESETS`; skipped paths in `.semgrepignore` | Docker, network access to Semgrep's rule registry |
| `pnpm security:workflows` | actionlint and zizmor over `.github/` | Docker |
| `pnpm alerts:check` | promtool over the alert rules of `infra/alerts/` and their tests; every alert has a runbook section | Docker |
| `pnpm api:diff [ref]` | The OpenAPI documents of this checkout against those of `ref` (default `origin/main`), with oasdiff; fails on a breaking change, except the checks `CONTRACT_DIFF_POLICY` reports as warnings (a new response enumeration value, API design §9) | Docker, Git |

In GitHub Actions each gate also writes its report to the job summary.

## Layout

| File | Contains |
| --- | --- |
| `src/policy.ts` | The policies: allowed licenses and their exceptions, audit exceptions, bundle budgets. Changing it changes what may merge, so it has code owners |
| `src/audit.ts`, `licenses.ts`, `spdx.ts`, `coverage.ts`, `budgets.ts`, `contracts.ts`, `scanners.ts` | The decisions, as pure functions with tests |
| `src/cli.ts`, `env.ts`, `process.ts` | The entry point and its connections to pnpm, Docker, Git and the file system |
| `scanners.Dockerfile` | The scanner images, one stage each, pinned by digest. Nothing builds it: the CLI reads the images, and Dependabot updates them |

`src/repository.test.ts` keeps duplicated versions in step: each Dockerfile installs the pnpm version of `package.json` and starts from the Node.js major of `.nvmrc`, pinned by digest; and the required checks of `.github/rulesets/main-checks.json` are exactly the jobs of the workflows.

## Checks

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/ci test` | Tests the gates, with a 90% coverage floor |
| `pnpm --filter @sb/ci typecheck` | Type-checks |
| `pnpm --filter @sb/ci lint` | ESLint with type-aware rules |
