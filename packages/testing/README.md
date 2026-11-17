# @sb/testing

Test infrastructure ([testing strategy §2, §7](../../docs/engineering/02-testing-strategy.md)). Today: PostgreSQL and Valkey containers for integration tests. Factories and the tenant-isolation harness come with P1.

A package's `vitest.integration.config.ts` names a global setup (`test/global-setup.ts`) that calls `createTestServicesSetup(prepare)`: the services start once per run, `prepare` applies the migrations once, and every test file reads the URLs with `inject('testServices')`.

The containers use the images of `infra/docker/compose.yaml` (a unit test keeps them in step) and the same bootstrap SQL, so tests see the production roles and privileges: `database.migrator`, `database.runtime`, `database.system`, and `database.superuser` for assertions only. They run on free ports and are removed afterwards, so integration tests need Docker but not `pnpm infra:up`.

For isolation, `withRollback(url, fn)` runs `fn` in a transaction that is always rolled back; code that opens its own transactions is isolated by giving each test its own store.
