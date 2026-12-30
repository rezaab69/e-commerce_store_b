import { describe, expect, it } from 'vitest';

import { checkSource } from './source.ts';

const FILE = 'src/sections/hero.tsx';
const OTHERS = { 'src/text.ts': '', 'locales/en.json': '{}', 'src/ui/index.tsx': '' };

const found = (code: string, file = FILE) =>
  checkSource({ ...OTHERS, [file]: code }, file).map((issue) => [issue.code, issue.detail]);
const client = (code: string) => found(`'use client';\n${code}`);

describe('imports', () => {
  it('takes the SDK, React and the theme’s own files', () => {
    const code = `
      import { css, defineSection } from '@sb/theme-sdk';
      import { useCart } from '@sb/theme-sdk/client';
      import type { ReactNode } from 'react';
      import en from '../../locales/en.json' with { type: 'json' };
      import { t } from '../text.ts';
      export * from '../ui';
      export const later = () => import('../text.ts');
    `;
    expect(found(code)).toEqual([]);
  });

  it.each([
    [`import fs from 'node:fs';`, 'node:fs'],
    [`import '@sb/theme-sdk/runtime';`, '@sb/theme-sdk/runtime'],
    [`export { db } from '@sb/db';`, '@sb/db'],
    [`type A = import('lodash').A;`, 'lodash'],
    [`import fs = require('fs');`, 'fs'],
    [`void import('axios');`, 'axios'],
    [`void import(name);`, 'an address that is computed'],
  ])('refuses %s', (code, detail) => {
    expect(found(code)).toContainEqual(['import_not_allowed', detail]);
  });

  it('refuses files that were not sent, inside the theme or out of it', () => {
    for (const path of ['./gone.ts', '../../../apps/api/src/main.ts', '../../../../../etc/x']) {
      expect(found(`import '${path}';`)).toEqual([['import_missing', path]]);
    }
  });
});

describe('globals', () => {
  it.each([
    ['process.env.SECRET', 'process'],
    ['globalThis.x', 'globalThis'],
    ['fetch("/cart")', 'fetch'],
    ['eval(x)', 'eval'],
    ['new Function(x)', 'Function'],
    ['({ process })', 'process'],
    ['(() => 1).constructor(x)', 'constructor'],
    ['({})["constructor"]', 'constructor'],
    ['Buffer.from(x)', 'Buffer'],
    ['import.meta.url', 'import.meta'],
  ])('refuses %s', (code, detail) => {
    expect(found(`export const a = (x: never) => ${code};`)).toContainEqual([
      'global_not_allowed',
      detail,
    ]);
  });

  it('lets client components use the browser, by name', () => {
    expect(
      client(`export const f = () => {
        if (typeof window === 'undefined') return;
        window.addEventListener('scroll', () => undefined);
        document.querySelector('main')?.focus();
        location.reload();
      };`),
    ).toEqual([]);
    expect(client(`window['fe' + 'tch']('/x');`)).toEqual([['computed_global', 'window']]);
    expect(client(`const w = window;`)).toEqual([['computed_global', 'window']]);
    expect(client(`navigator.sendBeacon('/x');`)).toEqual([['global_not_allowed', 'sendBeacon']]);
    expect(client(`document.cookie;`)).toEqual([['global_not_allowed', 'cookie']]);
    expect(found(`window.scrollTo(0, 0);`)).toEqual([
      ['global_not_allowed', 'window, outside a client component'],
    ]);
  });

  it('takes ordinary words for names, properties and types', () => {
    expect(
      found(`
        interface Place { readonly location: string; readonly process: string }
        const { location } = { location: 'x' } as Place;
        export const at = (parent: Place) => [location, parent.process, { fetch: 1 }.toString()];
      `),
    ).toEqual([['global_not_allowed', 'fetch']]);
  });
});

describe('what goes on the page', () => {
  it('refuses elements and HTML that go around the SDK', () => {
    expect(found(`export const A = () => <script src="/x.js" />;`)).toEqual([
      ['element_not_allowed', '<script>'],
    ]);
    expect(found(`export const A = () => <img src={x} alt="" />;`)).toEqual([
      ['element_not_allowed', '<img>'],
    ]);
    expect(client(`export const A = () => <img src={x} alt="" />;`)).toEqual([]);
    expect(found(`export const A = () => <p dangerouslySetInnerHTML={{ __html: x }} />;`)).toEqual([
      ['raw_html', 'dangerouslySetInnerHTML'],
    ]);
    expect(client(`document.body.innerHTML = x;`)).toEqual([['raw_html', 'innerHTML']]);
    expect(client(`document.createElement('script');`)).toEqual([
      ['element_not_allowed', 'script'],
    ]);
    expect(client(`document.createElement(name);`)).toEqual([
      ['element_not_allowed', 'an element that is computed'],
    ]);
  });

  it('refuses addresses outside the store, not the names of vocabularies', () => {
    expect(found(`export const a = 'https://cdn.example.com/x.js';`)).toEqual([
      ['external_address', 'https://cdn.example.com/x.js'],
    ]);
    expect(found('export const a = (x: string) => `//example.com/${x}`;')).toEqual([
      ['external_address', '//example.com/'],
    ]);
    expect(found(`export const a = 'javascript:x()';`)).toEqual([
      ['external_address', 'javascript:'],
    ]);
    expect(found(`export const a = 'http://www.w3.org/2000/svg';`)).toEqual([]);
  });

  it('refuses text in the code', () => {
    expect(found(`export const A = () => <p>Buy now</p>;`)).toEqual([
      ['hard_coded_text', 'Buy now'],
    ]);
    expect(found(`export const A = () => <p aria-label="Close">×</p>;`)).toEqual([
      ['hard_coded_text', 'aria-label="Close"'],
    ]);
    expect(found(`export const A = () => <p className="hero">{t('hero.title')} · 2</p>;`)).toEqual(
      [],
    );
  });

  it('refuses styles for one direction only, or that load others', () => {
    expect(found('export const a = css`.x { margin-left: 1rem }`;')).toEqual([
      ['physical_direction', 'margin-left'],
    ]);
    expect(found('export const a = css`.x { color: ${y}; float: left }`;')).toEqual([
      ['physical_direction', 'float:'],
    ]);
    expect(found('export const a = css`@import "x.css";`;')).toEqual([
      ['css_not_allowed', '@import'],
    ]);
    expect(found(`export const A = () => <p style={{ marginLeft: 1, color: 'red' }} />;`)).toEqual([
      ['physical_direction', 'marginLeft'],
    ]);
    expect(found('export const a = css`.x { margin-inline-start: 1rem }`;')).toEqual([]);
  });
});

describe('the file itself', () => {
  it('refuses what turns checks off, with the line', () => {
    const code = `// @ts-nocheck\nexport const a = 1; // eslint-disable-line`;
    expect(checkSource({ [FILE]: code }, FILE)).toMatchObject([
      { file: FILE, line: 1, code: 'check_disabled' },
      { file: FILE, line: 2, code: 'check_disabled' },
    ]);
  });

  it('says where it cannot be read, and nothing else', () => {
    const issues = checkSource({ [FILE]: 'export const a = {\nfetch(' }, FILE);
    expect(new Set(issues.map(({ code }) => code))).toEqual(new Set(['syntax_error']));
    expect(issues[0]?.line).toBe(2);
  });
});
