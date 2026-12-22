# @sb/generators

Code generators for the repository. Node.js runs them directly from their TypeScript source.

## `pnpm gen:module <name>`

Scaffolds a backend module of the API ([system architecture §6.2](../../docs/architecture/01-system-architecture.md#62-inside-a-module)) and registers it with the HTTP application:

```text
apps/api/src/modules/<name>/
  index.ts            the public interface: the only file other modules may import
  <name>.module.ts    the NestJS module
  README.md           the rules of the four layers
  domain/  application/  infrastructure/  interface/
```

It also adds the module to `apps/api/src/modules/modules.ts`, after the `gen:module` markers.

The generator refuses:

| Case | Why |
| --- | --- |
| A name that is not kebab-case | One naming style; the name becomes a folder and a class |
| A name missing from `apps/api/module-tiers.json` | The tier decides which modules it may import (system architecture §6.3). Placing a module is an architecture decision, made in that file first |
| A module that exists already | Nothing is overwritten |

`pnpm lint` then enforces the boundaries with dependency-cruiser: another module only through its `index.ts`, never a higher tier, `domain/` free of frameworks and I/O, `application/` free of adapters, HTTP and SQL.

## `pnpm gen:address-data`

Writes `packages/core/src/addresses/country-data.ts`: per country the fields of an address, their order and names, which are required, the regions and the postal pattern (CHK-003). The source is the address data of [libaddressinput](https://github.com/google/libaddressinput), licensed under CC BY 4.0; the generated file names it.

Run it to take over corrections, look at the difference, and commit it. The same data gives the same file.

## Commands

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/generators test` | Runs the generator against temporary directories, with an 80% coverage floor |
| `pnpm --filter @sb/generators typecheck` | Type-checks |
| `pnpm --filter @sb/generators lint` | ESLint with type-aware rules |
