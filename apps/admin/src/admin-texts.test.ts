import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { SOURCE_MESSAGES } from '@sb/i18n';
import { describe, expect, it } from 'vitest';

import { ADMIN_TEXT_GROUPS, adminTexts, editorTexts, SHARED_EDITOR_TEXTS } from '../admin-texts.ts';

const ROOTS = [import.meta.dirname, path.join(import.meta.dirname, '../../../packages/ui/src')];

describe('the texts in the admin’s build (NFR-PERF-05)', () => {
  it('are the admin’s groups, and those of the editor apart', () => {
    const { address, admin, ui } = SOURCE_MESSAGES;
    const catalog = JSON.stringify(SOURCE_MESSAGES);
    const first = JSON.parse(adminTexts(catalog)) as { admin: { editor: object } };
    const late = JSON.parse(editorTexts(catalog)) as object;
    expect(Object.keys(first.admin.editor).sort()).toEqual([...SHARED_EDITOR_TEXTS].sort());
    expect(Object.keys(late)).toContain('style');
    expect(Object.keys(late)).not.toContain('templates');
    const editor = { ...first.admin.editor, ...late };
    expect({ ...first, admin: { ...first.admin, editor } }).toEqual({ address, admin, ui });
  });

  it('leave to the editor only what nothing else names', async () => {
    const found: string[] = [];
    let uses = 0;
    for (const file of await readdir(import.meta.dirname, { recursive: true })) {
      if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file) || file.startsWith('editor'))
        continue;
      const code = await readFile(path.join(import.meta.dirname, file), 'utf8');
      // A group of the editor's, or a text in the function that takes them all.
      if (code.includes("'admin.editor.")) found.push(file);
      for (const [, body = ''] of code.matchAll(
        /const t = useTranslations\('admin\.editor'\);(.*?)\n\}/gsu,
      )) {
        for (const [, key = ''] of body.matchAll(/\bt\(\s*['"`]([a-zA-Z]+)/gu)) {
          uses += 1;
          if (!SHARED_EDITOR_TEXTS.includes(key)) found.push(`${file}: ${key}`);
        }
      }
    }
    expect(uses).toBeGreaterThanOrEqual(SHARED_EDITOR_TEXTS.length);
    expect(found).toEqual([]);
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
