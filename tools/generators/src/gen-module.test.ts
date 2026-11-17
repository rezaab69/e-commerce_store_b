import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { GenModuleError, generateModule, readModuleTiers, registerModule } from './gen-module.ts';

const REGISTRY = [
  "import type { Type } from '@nestjs/common';",
  '',
  '// gen:module imports',
  '',
  'export const BUSINESS_MODULES: readonly Type[] = [',
  '  // gen:module entries',
  '];',
  '',
].join('\n');

let apiRoot: string;

beforeEach(() => {
  apiRoot = mkdtempSync(join(tmpdir(), 'sb-gen-module-'));
  mkdirSync(join(apiRoot, 'src', 'modules'), { recursive: true });
  writeFileSync(join(apiRoot, 'src', 'modules', 'modules.ts'), REGISTRY);
  writeFileSync(
    join(apiRoot, 'module-tiers.json'),
    JSON.stringify({ tiers: [['identity'], ['catalog', 'shipping-rates'], ['cart']] }),
  );
});

afterEach(() => {
  rmSync(apiRoot, { recursive: true, force: true });
});

function read(path: string): string {
  return readFileSync(join(apiRoot, path), 'utf8');
}

describe('generateModule', () => {
  it('writes the module with its four layers and registers it', () => {
    const result = generateModule(apiRoot, 'catalog');

    expect(result.created).toEqual([
      'src/modules/catalog/index.ts',
      'src/modules/catalog/catalog.module.ts',
      'src/modules/catalog/README.md',
      'src/modules/catalog/domain/.gitkeep',
      'src/modules/catalog/application/.gitkeep',
      'src/modules/catalog/infrastructure/.gitkeep',
      'src/modules/catalog/interface/.gitkeep',
    ]);
    expect(result.updated).toEqual(['src/modules/modules.ts']);
    expect(read('src/modules/catalog/index.ts')).toContain(
      "export { CatalogModule } from './catalog.module.ts';",
    );
    expect(read('src/modules/catalog/catalog.module.ts')).toContain(
      'export class CatalogModule {}',
    );
    expect(read('src/modules/modules.ts')).toContain(
      "// gen:module imports\nimport { CatalogModule } from './catalog/index.ts';",
    );
    expect(read('src/modules/modules.ts')).toContain(
      '  // gen:module entries\n  CatalogModule,\n];',
    );
  });

  it('names the class of a multi-word module in PascalCase', () => {
    generateModule(apiRoot, 'shipping-rates');

    expect(read('src/modules/shipping-rates/shipping-rates.module.ts')).toContain(
      'export class ShippingRatesModule {}',
    );
  });

  it('keeps earlier registrations', () => {
    generateModule(apiRoot, 'identity');
    generateModule(apiRoot, 'cart');

    const registry = read('src/modules/modules.ts');
    expect(registry).toContain("import { IdentityModule } from './identity/index.ts';");
    expect(registry).toContain("import { CartModule } from './cart/index.ts';");
    expect(registry).toContain('  CartModule,\n  IdentityModule,\n];');
  });

  it.each([
    ['a name that is not kebab-case', 'Catalog', /kebab-case/],
    ['a name with a path in it', '../catalog', /kebab-case/],
    ['a module missing from the tier table', 'loyalty', /module-tiers\.json/],
  ])('refuses %s and writes nothing', (_, name, message) => {
    expect(() => generateModule(apiRoot, name)).toThrow(GenModuleError);
    expect(() => generateModule(apiRoot, name)).toThrow(message);
    expect(read('src/modules/modules.ts')).toBe(REGISTRY);
  });

  it('refuses a module that exists already', () => {
    generateModule(apiRoot, 'catalog');

    expect(() => generateModule(apiRoot, 'catalog')).toThrow(/already exists/);
  });

  it('refuses to write anything when the registry lost its markers', () => {
    writeFileSync(
      join(apiRoot, 'src', 'modules', 'modules.ts'),
      'export const BUSINESS_MODULES = [];\n',
    );

    expect(() => generateModule(apiRoot, 'catalog')).toThrow(/markers/);
    expect(existsSync(join(apiRoot, 'src', 'modules', 'catalog'))).toBe(false);
  });
});

describe('readModuleTiers', () => {
  it('reads the real tier table of the API, lowest tier first', () => {
    const tiers = readModuleTiers(join(import.meta.dirname, '..', '..', '..', 'apps', 'api'));

    expect(tiers[0]).toContain('identity');
    expect(tiers.flat()).toEqual(expect.arrayContaining(['catalog', 'cart', 'orders', 'checkout']));
    expect(tiers.flat().indexOf('orders')).toBeLessThan(tiers.flat().indexOf('checkout'));
  });

  it('rejects a malformed table', () => {
    writeFileSync(join(apiRoot, 'module-tiers.json'), JSON.stringify({ tiers: [] }));

    expect(() => readModuleTiers(apiRoot)).toThrow();
  });
});

describe('registerModule', () => {
  it('follows the indentation of the entries marker', () => {
    const source = 'x\n// gen:module imports\nconst list = [\n    // gen:module entries\n];\n';

    expect(registerModule(source, 'tax', 'TaxModule')).toContain(
      '    // gen:module entries\n    TaxModule,\n',
    );
  });
});
