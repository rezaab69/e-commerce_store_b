# @sb/infra

The `pnpm infra:*` commands: the local services of [`infra/docker/compose.yaml`](../../infra/docker/compose.yaml) and their idempotent bootstrap. How to use them is in the root [README](../../README.md#local-services); this file is about changing them.

## Layout

| Module | Does |
| --- | --- |
| `src/cli.ts` | Entry point that Node.js runs directly (type stripping); wires the real dependencies into `commands.ts` |
| `src/commands.ts` | `up`, `down`, `reset`, `logs`, `bootstrap`, `status`; every outside dependency is passed in, so tests need no Docker |
| `src/env.ts` | The settings schema, and the only module here that reads `process.env`. Precedence: the shell, then the root `.env`, then the defaults |
| `src/postgres.ts` | Pipes `infra/docker/postgres/bootstrap.sql` to `psql` in the container, after `\set` lines for the names and passwords |
| `src/storage.ts` | Creates the media bucket and applies its CORS rule through the S3 API |
| `src/search.ts` | Keeps the Meilisearch API key of the applications at a fixed uid with exactly the intended permissions |
| `src/status.ts` | Parses `docker compose ps` and renders the health report |

## Rules for changes

- **The bootstrap stays idempotent.** `infra:up` runs it after every start, so every step must succeed and change nothing when run again; `pnpm infra:bootstrap` twice in a row is the check.
- **A new setting** goes in `env.ts` with a working default, and in `.env.example` with the same value; a test compares the two. Compose receives it as `${SB_...:?use the pnpm infra commands}`.
- **A new service** gets a pinned image version, a health check, a named volume if it keeps data, a port bound to `127.0.0.1`, an entry in `SERVICES` (`status.ts`), and a row in the README and in [infrastructure §3](../../docs/architecture/08-infrastructure-and-operations.md#3-local-development).
- **Upgrading an image** is one image at a time, with a release at least 24 hours old, recorded in [tech stack §3.7](../../docs/architecture/02-tech-stack.md).

## Checks

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/infra test` | Unit tests, plus the entry point run as a child process; 80% coverage floor |
| `pnpm --filter @sb/infra lint` · `typecheck` | ESLint and TypeScript |
