// `pnpm gen:module <name>`: scaffolds a backend module of the API with the layout of system
// architecture §6.2 and registers it with the HTTP application.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { z } from 'zod';

/** A mistake of the caller, reported without a stack trace. */
export class GenModuleError extends Error {
  override name = 'GenModuleError';
}

export interface GeneratedModule {
  /** Paths relative to the API package. */
  readonly created: readonly string[];
  readonly updated: readonly string[];
}

const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const IMPORTS_MARKER = '// gen:module imports';
const ENTRIES_MARKER = '// gen:module entries';
const LAYERS = ['domain', 'application', 'infrastructure', 'interface'] as const;

const ModuleTiers = z.object({ tiers: z.array(z.array(z.string()).min(1)).min(1) });

/** The tiers of apps/api/module-tiers.json, lowest first. */
export function readModuleTiers(apiRoot: string): readonly (readonly string[])[] {
  const text = readFileSync(join(apiRoot, 'module-tiers.json'), 'utf8');
  return ModuleTiers.parse(JSON.parse(text)).tiers;
}

/**
 * Writes `src/modules/<name>/` and adds the module to `src/modules/modules.ts`.
 *
 * @throws {GenModuleError} when the name is not kebab-case, is not in the tier table, or the
 *   module exists already. Nothing is written then.
 */
export function generateModule(apiRoot: string, name: string): GeneratedModule {
  if (!NAME.test(name)) {
    throw new GenModuleError(`"${name}" is not a kebab-case module name, such as "catalog".`);
  }
  if (!readModuleTiers(apiRoot).some((tier) => tier.includes(name))) {
    throw new GenModuleError(
      `"${name}" is not in apps/api/module-tiers.json. Which modules it may depend on is an ` +
        'architecture decision (system architecture §6.3): add it to a tier there first.',
    );
  }
  const modules = join(apiRoot, 'src', 'modules');
  if (existsSync(join(modules, name))) {
    throw new GenModuleError(`apps/api/src/modules/${name} already exists.`);
  }
  const registryPath = join(modules, 'modules.ts');
  const className = `${toPascalCase(name)}Module`;
  const registry = registerModule(readFileSync(registryPath, 'utf8'), name, className);

  const files = moduleFiles(name, className);
  for (const [path, contents] of Object.entries(files)) {
    const target = join(modules, name, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }
  writeFileSync(registryPath, registry);
  return {
    created: Object.keys(files).map((path) => `src/modules/${name}/${path}`),
    updated: ['src/modules/modules.ts'],
  };
}

/** `modules.ts` with the module's import and entry added after their markers. */
export function registerModule(source: string, name: string, className: string): string {
  const entries = new RegExp(`^([ \\t]*)${RegExp.escape(ENTRIES_MARKER)}$`, 'm');
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- an escaped constant, anchored, over the repository's own file
  if (!source.includes(IMPORTS_MARKER) || !entries.test(source)) {
    throw new GenModuleError('apps/api/src/modules/modules.ts has lost its gen:module markers.');
  }
  return source
    .replace(
      IMPORTS_MARKER,
      `${IMPORTS_MARKER}\nimport { ${className} } from './${name}/index.ts';`,
    )
    .replace(entries, `$1${ENTRIES_MARKER}\n$1${className},`);
}

function toPascalCase(name: string): string {
  return name
    .split('-')
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join('');
}

function moduleFiles(name: string, className: string): Record<string, string> {
  const files: Record<string, string> = {
    'index.ts': [
      `// The public interface of the ${name} module (system architecture §6.2): the only file`,
      '// other modules may import. Export the NestJS module and what other modules may call.',
      `export { ${className} } from './${name}.module.ts';`,
      '',
    ].join('\n'),
    [`${name}.module.ts`]: [
      "import { Module } from '@nestjs/common';",
      '',
      `/** The ${name} module; its responsibility is its row in system architecture §6.1. */`,
      '@Module({',
      '  imports: [],',
      '  controllers: [],',
      '  providers: [],',
      '  exports: [],',
      '})',
      `export class ${className} {}`,
      '',
    ].join('\n'),
    'README.md': [
      `# The ${name} module`,
      '',
      'What this module owns is its row in the [module map of system architecture §6.1](../../../../../docs/architecture/01-system-architecture.md#61-module-map).',
      '',
      '| Folder | Holds | Must not |',
      '| --- | --- | --- |',
      '| `domain/` | Entities, value objects, domain services, events, invariants | Import frameworks, the ORM, or anything doing I/O |',
      '| `application/` | One use case per command or query; the ports the module needs | Know about HTTP or SQL |',
      '| `infrastructure/` | Repositories and provider adapters | Contain business rules |',
      '| `interface/` | Controllers bound to contracts, job processors, event subscribers | Contain business rules |',
      '',
      'Other modules import only `index.ts`. These rules are engineering standards §4, and `pnpm lint` checks them.',
      '',
    ].join('\n'),
  };
  for (const layer of LAYERS) files[`${layer}/.gitkeep`] = '';
  return files;
}
