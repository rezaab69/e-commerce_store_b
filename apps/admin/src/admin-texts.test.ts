import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { SOURCE_MESSAGES } from '@sb/i18n';
import { describe, expect, it } from 'vitest';

import { ADMIN_TEXT_GROUPS, adminTexts } from '../admin-texts.ts';

const ROOTS = [import.meta.dirname, path.join(import.meta.dirname, '../../../packages/ui/src')];

describe('the texts in the admin’s build (NFR-PERF-05)', () => {
  it('are the admin’s groups, whole', () => {
    const { address, admin, ui } = SOURCE_MESSAGES;
    expect(JSON.parse(adminTexts(JSON.stringify(SOURCE_MESSAGES)))).toEqual({ address, admin, ui });
  });

  it('hold every group that a screen names', async () => {
    const left = Object.keys(SOURCE_MESSAGES).filter((group) => !ADMIN_TEXT_GROUPS.includes(group));
    // The start of a key in quotes, or a group on its own given to useTranslations.
    const named = new RegExp(
      `['"\`](?:${left.join('|')})\\.[a-z]|useTranslations\\(\\s*['"](?:${left.join('|')})['"]`,
      'i',
    );
    const found: string[] = [];
    for (const root of ROOTS) {
      for (const file of await readdir(root, { recursive: true })) {
        if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
        if (named.test(await readFile(path.join(root, file), 'utf8'))) found.push(file);
      }
    }
    expect(left).toContain('storefront');
    expect(found).toEqual([]);
  });
});
