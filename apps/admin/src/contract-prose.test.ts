import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';

import { contractProse, withoutProse } from '../contract-prose.ts';

const parse = (code: string): unknown => parseSync('contract.js', code).program;
const without = (code: string): string => withoutProse(code, parse(code));

describe('the contracts’ prose in the build (NFR-PERF-05)', () => {
  it('goes, however it is written, and leaves the lines where they were', () => {
    expect(
      without(
        [
          'const a = z.string().meta({ examples: ["x"], description: "One" });',
          'const b = defineRoute({ summary: "List", description: "Two" +',
          '  `three ${4}`, path: "/x" });',
        ].join('\n'),
      ),
    ).toBe(
      [
        `const a = z.string().meta({ examples: ["x"], description: '' });`,
        `const b = defineRoute({ summary: '-', description: ''`,
        ', path: "/x" });',
      ].join('\n'),
    );
  });

  it('goes with its `.meta` when that says nothing else but a name', () => {
    expect(
      without(
        [
          'const a = z.object({ b: z.int().meta({ description: "B" }) }).meta({ id: "A" });',
          'const c = z',
          '  .string()',
          '  .meta({',
          '    id: "C",',
          '    description: `One ${2}`,',
          '  })',
          '  .optional();',
          'const d = z.string().meta({ id });',
        ].join('\n'),
      ),
    ).toBe(
      [
        'const a = z.object({ b: z.int() });',
        'const c = z',
        '  .string()',
        '  ',
        '',
        '',
        '',
        '  .optional();',
        'const d = z.string().meta({ id });',
      ].join('\n'),
    );
  });

  it.each([
    'const c = z.object({ description: z.string(), summary: Summary, title: "x" });',
    // The name of a column of a CSV file.
    'const COLUMNS = { description: "Description" };',
    'const d = z.string().meta({ examples: [{ description: "Kept" }] });',
  ])('is not taken for a field of that name: %s', (code) => {
    expect(without(code)).toBe(code);
  });

  it('is looked for in the contracts alone, and only when the admin is built', () => {
    const plugin = contractProse();
    expect(plugin.apply).toBe('build');
    const transform = plugin.transform as unknown as (
      this: { parse: typeof parse },
      code: string,
      id: string,
    ) => unknown;
    const context = { parse };
    const code = 'f.meta({ description: "x" })';
    expect(transform.call(context, code, '/r/apps/admin/src/a.ts')).toBeNull();
    expect(transform.call(context, code, '/r/packages/contracts/src/a.ts')).toEqual({
      code: 'f',
      map: null,
    });
  });
});
