import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { type Budget, formatBudgetResult, initialJavaScript, measureBudget } from './budgets.ts';

// A Vite manifest (build.manifest): the entry statically imports a shared chunk, which imports a
// vendor chunk; a route is loaded on demand and must not count towards the initial load.
const MANIFEST = {
  'index.html': {
    file: 'assets/index-abc.js',
    src: 'index.html',
    isEntry: true,
    imports: ['_shared-def.js'],
    dynamicImports: ['src/routes/settings.tsx'],
    css: ['assets/index-123.css'],
  },
  '_shared-def.js': { file: 'assets/shared-def.js', imports: ['_vendor-ghi.js'] },
  '_vendor-ghi.js': { file: 'assets/vendor-ghi.js', imports: ['_shared-def.js'] },
  'src/routes/settings.tsx': {
    file: 'assets/settings-jkl.js',
    src: 'src/routes/settings.tsx',
    isDynamicEntry: true,
    imports: ['_shared-def.js'],
  },
  'assets/logo.svg': { file: 'assets/logo-mno.svg', src: 'assets/logo.svg' },
};

const BUDGET: Budget = {
  name: 'admin initial JavaScript',
  requirement: 'NFR-PERF-05',
  directory: 'apps/admin/dist',
  maxGzipBytes: 300_000,
};

describe('initialJavaScript', () => {
  it('follows the static imports of every entry, once each, and skips dynamic imports', () => {
    expect(initialJavaScript(MANIFEST)).toEqual([
      'assets/index-abc.js',
      'assets/shared-def.js',
      'assets/vendor-ghi.js',
    ]);
  });

  it('rejects a manifest without an entry, which would measure nothing', () => {
    expect(() => initialJavaScript({ 'a.js': { file: 'a.js' } })).toThrow(/no entry/);
  });

  it('rejects an import that the manifest does not list', () => {
    expect(() =>
      initialJavaScript({ 'index.html': { file: 'a.js', isEntry: true, imports: ['_gone.js'] } }),
    ).toThrow(/_gone\.js/);
  });

  it('rejects a file that is not a Vite manifest', () => {
    expect(() => initialJavaScript([])).toThrow(/Vite manifest/);
  });
});

describe('measureBudget', () => {
  const contents: Record<string, string> = {
    'assets/index-abc.js': 'console.log("entry");'.repeat(50),
    'assets/shared-def.js': 'export const shared = 1;',
    'assets/vendor-ghi.js': 'export const vendor = 2;'.repeat(10),
  };

  function readFile(file: string): Buffer {
    const text = contents[file];
    if (text === undefined) throw new Error(`unexpected read of ${file}`);
    return Buffer.from(text);
  }

  function gzipped(file: string): number {
    return gzipSync(readFile(file)).byteLength;
  }

  it('sums the compressed size of the initial JavaScript', () => {
    const result = measureBudget(BUDGET, MANIFEST, readFile);
    expect(result.files).toEqual([
      { file: 'assets/index-abc.js', gzipBytes: gzipped('assets/index-abc.js') },
      { file: 'assets/shared-def.js', gzipBytes: gzipped('assets/shared-def.js') },
      { file: 'assets/vendor-ghi.js', gzipBytes: gzipped('assets/vendor-ghi.js') },
    ]);
    expect(result.totalGzipBytes).toBe(
      gzipped('assets/index-abc.js') +
        gzipped('assets/shared-def.js') +
        gzipped('assets/vendor-ghi.js'),
    );
    expect(result.passed).toBe(true);
  });

  it('fails when the total exceeds the budget', () => {
    const result = measureBudget({ ...BUDGET, maxGzipBytes: 50 }, MANIFEST, readFile);
    expect(result.passed).toBe(false);
  });

  it('passes at exactly the budget', () => {
    const total = measureBudget(BUDGET, MANIFEST, readFile).totalGzipBytes;
    expect(measureBudget({ ...BUDGET, maxGzipBytes: total }, MANIFEST, readFile).passed).toBe(true);
  });
});

describe('formatBudgetResult', () => {
  it('states the total against the budget and lists the files', () => {
    const text = formatBudgetResult({
      budget: BUDGET,
      files: [
        { file: 'assets/index-abc.js', gzipBytes: 150_000 },
        { file: 'assets/vendor-ghi.js', gzipBytes: 18_500 },
      ],
      totalGzipBytes: 168_500,
      passed: true,
    });
    expect(text.split('\n')).toEqual([
      'admin initial JavaScript (NFR-PERF-05): 168.5 kB of 300 kB gzip — within budget',
      '  150 kB  assets/index-abc.js',
      '  18.5 kB  assets/vendor-ghi.js',
    ]);
  });

  it('says by how much a budget is exceeded', () => {
    const text = formatBudgetResult({
      budget: BUDGET,
      files: [{ file: 'assets/index-abc.js', gzipBytes: 312_345 }],
      totalGzipBytes: 312_345,
      passed: false,
    });
    expect(text.split('\n')[0]).toBe(
      'admin initial JavaScript (NFR-PERF-05): 312.3 kB of 300 kB gzip — over budget by 12.3 kB',
    );
  });
});
