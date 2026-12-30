// The commands as a developer runs them, on themes made from the starter. The folders are inside
// this package, where the SDK and React are found as in a theme with its packages installed.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { run, type Surroundings } from './run.ts';
import { createTheme } from './starter.ts';

const SCRATCH = join(import.meta.dirname, '..', '.scratch');
const CODE_TIMEOUT = 60_000;

let folder: string;
let lines: string[];
const fetchImpl = vi.fn<typeof fetch>();

const command = (args: readonly string[], env: Surroundings['env'] = {}) =>
  run(args, {
    print: (line) => lines.push(line),
    fetch: fetchImpl,
    stopped: () => Promise.resolve(),
    env,
  });

beforeAll(() => {
  mkdirSync(SCRATCH, { recursive: true });
  folder = mkdtempSync(join(SCRATCH, 'theme-'));
  createTheme(folder, { slug: 'aurora', name: 'Aurora' });
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(() => {
  lines = [];
  fetchImpl.mockReset();
});

/** Runs `work` with a file of the theme changed, and puts it back. */
async function withFile(path: string, text: string, work: () => Promise<void>): Promise<void> {
  const before = readFileSync(join(folder, path), 'utf8');
  writeFileSync(join(folder, path), text);
  try {
    await work();
  } finally {
    writeFileSync(join(folder, path), before);
  }
}

describe('sb-theme', () => {
  it('explains itself', async () => {
    expect(await command([])).toBe(2);
    expect(lines[0]).toContain('Usage: sb-theme');
  });

  it('starts a theme in a new folder, and says what is missing', async () => {
    const made = join(folder, '..', 'made');
    try {
      expect(await command(['init', made, '--name', 'Quiet Shop'])).toBe(0);
      expect(JSON.parse(readFileSync(join(made, 'theme.json'), 'utf8'))).toMatchObject({
        slug: 'quiet-shop',
      });
    } finally {
      rmSync(made, { recursive: true, force: true });
    }
    expect(await command(['init'])).toBe(2);
    expect(await command(['init', folder, '--name', '؟'])).toBe(2);
  });

  it('takes a manifest that a formatter has been over, and no other than the code’s', async () => {
    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as object;
    await withFile('manifest.json', JSON.stringify(manifest), async () => {
      expect(await command(['check', folder]), lines.join('\n')).toBe(0);
    });
    lines = [];
    const other = JSON.stringify({ ...manifest, colorSchemes: ['default'] });
    await withFile('manifest.json', other, async () => {
      expect(await command(['check', folder])).toBe(1);
      expect(lines.join('\n')).toContain('Run sb-theme manifest');
    });
  }, 60_000);

  it('wants both the address and the key of a store', async () => {
    expect(await command(['dev', folder, '--key', 'pk_1'])).toBe(2);
  });

  it(
    'shows the theme until the developer stops it',
    async () => {
      expect(await command(['dev', folder, '--port', '0'])).toBe(0);
      const url = /^(http:\/\/127\.0\.0\.1:\d+\/) {2}Stop it with Ctrl\+C\.$/.exec(
        lines[0] ?? '',
      )?.[1];
      await expect(fetch(url ?? '')).rejects.toThrow('fetch failed');
    },
    CODE_TIMEOUT,
  );

  it('asks for what submitting needs, before it checks anything', async () => {
    expect(await command(['submit', folder], { SB_API_URL: 'https://api.test' })).toBe(2);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('sb-theme with the theme’s code', { timeout: CODE_TIMEOUT }, () => {
  it('writes one file to send once the check passes', async () => {
    expect(await command(['package', folder]), lines.join('\n')).toBe(0);

    const written = readFileSync(join(folder, 'aurora-1.0.0.sbtheme.json'), 'utf8');
    expect(JSON.parse(written)).toMatchObject({
      format: 1,
      files: { 'theme.json': expect.stringContaining('aurora') as string },
    });
  });

  it('reports what the platform would refuse, and does not run it', async () => {
    const ran = join(folder, 'ran');
    const code = `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(ran)}, '');\n`;
    await withFile('src/styles.ts', code, async () => {
      expect(await command(['check', folder])).toBe(1);
    });

    expect(lines.join('\n')).toContain('src/styles.ts:1');
    expect(() => readFileSync(ran)).toThrow();
  });

  it('reports a manifest that is not the code’s, which `manifest` writes', async () => {
    const theme = readFileSync(join(folder, 'src/theme.tsx'), 'utf8');
    const manifest = readFileSync(join(folder, 'manifest.json'), 'utf8');
    await withFile('manifest.json', manifest, () =>
      withFile('src/theme.tsx', theme.replace("'1.0.0'", "'1.1.0'"), async () => {
        expect(await command(['check', folder])).toBe(1);
        expect(lines.join('\n')).toContain('sb-theme manifest');

        expect(await command(['manifest', folder])).toBe(0);
        expect(await command(['check', folder])).toBe(0);
        expect(readFileSync(join(folder, 'manifest.json'), 'utf8')).toContain('"1.1.0"');
      }),
    );
  });

  it('reports a section that needs its data to render', async () => {
    const path = 'src/sections/product.tsx';
    const source = readFileSync(join(folder, path), 'utf8');
    const fragile = source
      .replace('product === null ? null : (', '((product) => (')
      .replace('</section>\n    ),', '</section>\n    ))(product as NonNullable<typeof product>),');
    expect(fragile).not.toBe(source);
    await withFile(path, fragile, async () => {
      expect(await command(['check', folder])).toBe(1);
    });

    expect(lines.join('\n')).toMatch(/product-main \(en, without data\)/);
  });

  it('sends the files with the token, and shows what the platform says', async () => {
    const env = { SB_API_URL: 'https://api.test', SB_API_TOKEN: 'sbt_1', SB_STORE_ID: 'store_1' };
    fetchImpl.mockResolvedValueOnce(
      Response.json(
        {
          id: 'tsub_01jgxjr6g5fkhv6z2m8d1qk3wt',
          slug: 'aurora',
          name: 'Aurora',
          version: '1.0.0',
          status: 'waiting',
          note: null,
          submittedAt: '2026-12-29T09:00:00.000Z',
          decidedAt: null,
        },
        { status: 201 },
      ),
    );
    expect(await command(['submit', folder], env), lines.join('\n')).toBe(0);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toEqual(new URL('https://api.test/admin/v1/stores/store_1/theme-submissions'));
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer sbt_1');
    expect(lines.at(-1)).toContain('Sent Aurora 1.0.0');

    fetchImpl.mockResolvedValueOnce(
      Response.json(
        {
          detail: 'No.',
          errors: [{ path: 'src/x.ts:2', code: 'syntax_error', message: 'Broken.' }],
        },
        { status: 422 },
      ),
    );
    expect(await command(['submit', folder], env)).toBe(1);
    expect(lines.slice(-2)).toEqual(['The platform answered 422. No.', 'src/x.ts:2  Broken.']);

    fetchImpl.mockResolvedValueOnce(new Response('<html>', { status: 502 }));
    expect(await command(['submit', folder], env)).toBe(1);
    expect(lines.at(-1)).toBe('The platform answered 502.');
  });
});
