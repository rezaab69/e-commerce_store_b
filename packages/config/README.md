# @sb/config

Shared configuration for every workspace package: TypeScript compiler presets, the ESLint flat configuration, the Prettier options, and the helpers every process uses to validate its environment.

## Use

| Tool | In a package | Notes |
| --- | --- | --- |
| TypeScript | `"extends": "@sb/config/tsconfig/library.json"` in `tsconfig.json` | `base.json` holds the strictness and module settings every preset shares |
| ESLint | `export default createConfig({ tsconfigRootDir: import.meta.dirname });` in `eslint.config.js`, with `createConfig` imported from `@sb/config/eslint`; packages with React code use `createReactConfig` instead, and themes `createThemeConfig` | Type-aware rules through the TypeScript project service |
| Prettier | Nothing: the root `prettier.config.js` applies to the whole repository | Markdown is excluded; markdownlint checks it |
| Environment | `import { validateEnv } from '@sb/config/env';` in the process's `env.ts` | See below |

## Environment schemas

Engineering standards §4.2: a process reads its configuration once, at start, from a validated schema, and refuses to start when it is invalid. Each process declares its variables in one module named `env.ts`, the only file where ESLint allows `process.env`:

```ts
import { envList, envPort, envUrl, validateEnv } from '@sb/config/env';
import { z } from 'zod';

const schema = z.object({
  PORT: envPort().default(4000),
  DATABASE_URL: envUrl({ protocols: ['postgres', 'postgresql'] }),
  CORS_ORIGINS: envList(envUrl({ protocols: ['http', 'https'] })).default([]),
});

export const env = validateEnv(schema, process.env);
```

| Export | Does |
| --- | --- |
| `validateEnv(schema, source)` | Reads only the declared variables, treats an empty value as unset, and returns them typed and deeply frozen. Otherwise throws `EnvValidationError` listing every problem at once; messages name variables and never repeat values, which may be secrets |
| `envPort()` | A port from 1 to 65535, in plain decimal digits |
| `envInteger({ min, max })` | A whole number from `min` to `max`, in plain decimal digits |
| `envUrl({ protocols })` | An absolute URL with a host and one of the given schemes |
| `envList(item?)` | A comma-separated list; items are trimmed, empty ones dropped, and each validated by `item` |
| `envSecret({ minLength })` | A password or key with a minimum length |
| `envHex({ minBytes })` | Hexadecimal key material of at least `minBytes` bytes |

The helpers are platform-neutral: the caller passes `process.env`, a parsed `.env` file or `import.meta.env`. Their users are `tools/infra/src/env.ts` and `apps/api/src/env.ts`.

## Presets

| Preset | For | Adds to `base.json` |
| --- | --- | --- |
| `tsconfig/library.json` | Platform-neutral libraries such as `core`, `contracts` and `pricing` | `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly` |
| `tsconfig/nest-app.json` | `apps/api`, compiled by `tsc` because its decorators are not erasable | Node.js types, `experimentalDecorators` and `emitDecoratorMetadata` for dependency injection, `rewriteRelativeImportExtensions` so `./x.ts` imports compile to `./x.js`, source maps, `src/` to `dist/` |
| `tsconfig/react.json` | Code a bundler compiles: `packages/ui`, `apps/admin`, `apps/storefront` | The DOM library, `jsx: react-jsx`, `moduleResolution: bundler`, `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly` |

The `nest-app.json` build emits only the app's own files: the workspace packages it imports stay TypeScript source, which Node.js runs through type stripping. Vitest compiles the decorators itself (Vite's Oxc transformer emits their metadata when the tsconfig enables it).

## React code

`createReactConfig` is `createConfig` plus:

- ESLint React's type-checked recommended rules, including the React Compiler and hooks rules, all as errors (the preset makes some of them warnings, which would not fail `pnpm lint`);
- no literal text in JSX or in user-facing attributes (`aria-label`, `title`, `alt`, `placeholder`, ...): text comes from `@sb/i18n` (engineering standards §7.3, NFR-I18N-01);
- no physical layout utilities (`ml-`, `pr-`, `left-`, `text-right`, `border-l`, `rounded-r`, ...) and no physical properties in `style`: the logical ones mirror in right-to-left locales (UX §10).

Tests and tool configuration may contain literal text.

## Themes

`createThemeConfig` is `createReactConfig` plus one rule for a theme's `src/` (engineering standards §1, storefront §3): it may import only `@sb/theme-sdk` (its main entry, not `/document` or `/runtime`), `react`, `react-dom` and its own files, by relative path. Any other import, type import or re-export is an error; its tests may import test tools. The rule is `no-restricted-imports` with the pattern `THEME_IMPORT_RESTRICTIONS`, which `src/theme-imports.test.ts` runs through ESLint.

## Conventions these presets establish

- **ES modules everywhere.** Every package sets `"type": "module"`.
- **Relative imports name the TypeScript file:** `import { ok } from './result.ts';`.
- **Library packages publish their TypeScript source.** `exports` points at `src/index.ts` and consumers compile it: Vite and Vitest directly, Next.js through `transpilePackages`, Node.js through its built-in type stripping. Library packages therefore have no build step and use only erasable syntax (`erasableSyntaxOnly`): no enums, namespaces or constructor parameter properties.
- **Explicit `types`.** TypeScript 6 defaults `types` to `[]`, so a package that needs Node.js or DOM types lists them itself. `base.json` provides only the ES2025 library.
- **Injected time and randomness.** The ESLint configuration rejects `new Date()`, `Date.now()`, `Math.random()` and `crypto.randomUUID()`; code receives a `Clock` or an `IdGenerator` from `@sb/core` instead (engineering standards §3).
- **One reader of the environment.** ESLint rejects `process.env` everywhere except in modules named `env.ts` and in tool configuration files (`*.config.*`).
- **Only the environment helpers ship.** Applications depend on this package for `@sb/config/env`, which needs only Zod. ESLint's plugins are development dependencies here: the workspace installs them for every package's lint, and a production install (`pnpm install --prod`, as in the API image) leaves them out.

## Checks

| Command | Does |
| --- | --- |
| `pnpm --filter @sb/config lint` | Lints this package |
| `pnpm --filter @sb/config typecheck` | Type-checks the TypeScript, and the JavaScript through its JSDoc annotations |
| `pnpm --filter @sb/config test` | Tests the environment helpers and the theme import rule, with a 95% coverage floor |
