# @sb/core

The shared kernel: types and pure functions that every other package builds on. It performs no I/O and has no workspace dependencies (engineering standards §1).

| Module | Provides | Specification |
| --- | --- | --- |
| `result.ts` | `Result` with `ok`, `err` and combinators, for expected failures | Engineering standards §4.2 |
| `errors.ts` | `AppError` with the problem codes of the API; `invariant` and `assertNever` for defects | API design §7 |
| `uuid.ts`, `type-id.ts`, `id-prefixes.ts` | Canonical UUIDs, public TypeIDs and the prefix registry | Data model §1.2 and §2; ADR-011 |
| `id-generator.ts`, `clock.ts` | An injectable UUIDv7 generator and clock, with a manual clock for tests | Engineering standards §3; testing strategy §7 |
| `currency.ts`, `money.ts` | ISO 4217 minor-unit exponents and the `Money` value type | Commerce flows §2.2; ADR-011 |

## Rules

- Code never reads the clock or creates identifiers directly: it receives a `Clock` and an `IdGenerator`. The shared ESLint configuration rejects `new Date()`, `Date.now()`, `Math.random()` and `crypto.randomUUID()`.
- Expected failures are returned as a `Result`; a thrown exception means a defect.
- Money arithmetic and allocation do not belong here: they are in `@sb/pricing`, and the shared lint rule refuses arithmetic on amounts elsewhere (P4-WP1). Amounts are formatted for people by `@sb/i18n`.
- A TypeID prefix is never changed or reused once published. A new prefix is added to `id-prefixes.ts` and to the data model §2 table in the same change.
- The currency table follows ISO 4217 and is reviewed whenever the standard is amended.

## Commands

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/core test` | Unit and property tests with coverage; fails below 95% on any metric |
| `pnpm --filter @sb/core typecheck` | Type-checks the package |
| `pnpm --filter @sb/core lint` | ESLint with type-aware rules |
