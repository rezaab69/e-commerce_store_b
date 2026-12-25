// P3.4.7 (engineering standards §7.2; storefront §7): the store pages never read cookies or
// headers on the server, so every visitor gets the same page and it can be cached. The test walks
// the modules the route trees import, the theme's included, and refuses any that reaches for the
// request: `next/headers` (`cookies`, `headers`, `draftMode`) or `connection`. Nor do they set a
// cookie: a response that sets one is never cached (storefront §8; P3.9.4), and public pages are.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SOURCE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SOURCE, '../../..');

/** The route trees of store pages: everything a shopper's request can render. */
const ROUTE_TREES = ['app/live', 'app/draft', 'app/seo'];

/** Workspace packages whose source the pages render, by import specifier. */
const WORKSPACE_ENTRIES: Readonly<Record<string, string>> = {
  '@sb/theme-base': join(ROOT, 'themes/base/src/theme.tsx'),
  '@sb/theme-sdk': join(ROOT, 'packages/theme-sdk/src/index.ts'),
  '@sb/theme-sdk/runtime': join(ROOT, 'packages/theme-sdk/src/runtime/index.ts'),
  '@sb/theme-sdk/client': join(ROOT, 'packages/theme-sdk/src/client/index.ts'),
  '@sb/theme-sdk/document': join(ROOT, 'packages/theme-sdk/src/document/index.ts'),
};

/** What reads the request on the server. */
const FORBIDDEN: readonly [RegExp, string][] = [
  [/from\s+['"]next\/headers['"]/, 'imports next/headers'],
  [/import\(\s*['"]next\/headers['"]\s*\)/, 'imports next/headers'],
  [/\b(?:cookies|headers|draftMode)\s*\(\s*\)/, 'calls cookies(), headers() or draftMode()'],
  [/\bconnection\s*\(\s*\)/, 'calls connection()'],
  [/set-cookie/i, 'sets a cookie'],
  [/\.cookies\.(?:set|delete)\s*\(/, 'sets a cookie'],
];

const IMPORT =
  /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function filesUnder(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

function resolveImport(from: string, specifier: string): string | null {
  if (specifier in WORKSPACE_ENTRIES) return WORKSPACE_ENTRIES[specifier] ?? null;
  if (!specifier.startsWith('.')) return null;
  const path = resolve(dirname(from), specifier);
  for (const candidate of [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts')]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not this one.
    }
  }
  throw new Error(`${relative(ROOT, from)} imports ${specifier}, which does not resolve`);
}

/** Every module reachable from `entries`, by path, with its source. */
function moduleGraph(entries: readonly string[]): Map<string, string> {
  const seen = new Map<string, string>();
  const queue = [...entries];
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    if (seen.has(path) || path.endsWith('.json')) continue;
    const source = readFileSync(path, 'utf8');
    seen.set(path, source);
    for (const match of source.matchAll(IMPORT)) {
      const target = resolveImport(path, match[1] ?? match[2] ?? '');
      if (target !== null) queue.push(target);
    }
  }
  return seen;
}

function violationsOf(source: string): string[] {
  // Comments may name what is forbidden.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  return FORBIDDEN.flatMap(([pattern, what]) => (pattern.test(code) ? [what] : []));
}

describe('the store pages', () => {
  const entries = ROUTE_TREES.flatMap((tree) => filesUnder(join(SOURCE, tree)));
  const graph = moduleGraph(entries);

  it('include the renderer and the theme in what is checked', () => {
    const checked = [...graph.keys()].map((path) => relative(ROOT, path));
    expect(checked).toEqual(
      expect.arrayContaining([
        'apps/storefront/src/render/store-page.tsx',
        'apps/storefront/src/render/sections.tsx',
        'apps/storefront/src/render/request.ts',
        'themes/base/src/sections/header.tsx',
        'packages/theme-sdk/src/primitives/link.tsx',
      ]),
    );
  });

  it('never read cookies or headers on the server, nor set a cookie', () => {
    const offenders = [...graph].flatMap(([path, source]) =>
      violationsOf(source).map((what) => `${relative(ROOT, path)} ${what}`),
    );
    expect(offenders).toEqual([]);
  });

  it('leave the shopper’s cookie to the shopper’s own routes, which no page imports', () => {
    // `app/shopper` acts for one shopper and is never cached (storefront §9): the one exception.
    const shopper = [...graph.keys()]
      .map((path) => relative(SOURCE, path))
      .filter((path) => /^(?:app\/)?shopper\//.test(path));
    expect(shopper).toEqual([]);
    const routes = [...moduleGraph(filesUnder(join(SOURCE, 'app/shopper'))).entries()];
    const setting = routes.filter(([, source]) => violationsOf(source).length > 0);
    expect(setting.map(([path]) => relative(SOURCE, path))).toEqual(
      expect.arrayContaining([
        'shopper/access.ts',
        'shopper/account.ts',
        'shopper/cart.ts',
        'shopper/checkout.ts',
        'shopper/restore.ts',
        'shopper/tracking.ts',
      ]),
    );
    expect(setting).toHaveLength(6);
  });

  it('would be caught reading them', () => {
    expect(violationsOf("import { cookies } from 'next/headers';")).toEqual([
      'imports next/headers',
    ]);
    expect(violationsOf('const all = await headers();')).toEqual([
      'calls cookies(), headers() or draftMode()',
    ]);
    expect(violationsOf('await connection();')).toEqual(['calls connection()']);
    expect(violationsOf('// headers() is not read here')).toEqual([]);
    expect(violationsOf("response.headers.append('Set-Cookie', 'a=b');")).toEqual([
      'sets a cookie',
    ]);
    expect(violationsOf("response.cookies.set('cart', 'c1');")).toEqual(['sets a cookie']);
  });
});
