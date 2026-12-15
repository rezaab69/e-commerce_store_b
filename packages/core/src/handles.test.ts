import { describe, expect, it } from 'vitest';

import { handleFromTitle, handleWithNumber, nextFreeHandle } from './handles.ts';

const RULES = { maxLength: 12, fallback: 'menu' };

describe('handles', () => {
  it('are a title’s words, lowercase, in its own script, joined by hyphens', () => {
    expect(handleFromTitle('  Main Menu!  ', RULES)).toBe('main-menu');
    expect(handleFromTitle('Ménü Haupt', RULES)).toBe('ménü-haupt');
    expect(handleFromTitle('القائمة', RULES)).toBe('القائمة');
  });

  it('fall back when a title has no word, and stay within the length without a hyphen at the end', () => {
    expect(handleFromTitle('!!!', RULES)).toBe('menu');
    expect(handleFromTitle('footer links extra', RULES)).toBe('footer-links');
    expect(handleWithNumber('footer-links', 12, RULES)).toBe('footer-li-12');
  });

  it('take the first free number, case aside', () => {
    expect(nextFreeHandle('main', [], RULES)).toBe('main');
    expect(nextFreeHandle('main', ['MAIN', 'main-2'], RULES)).toBe('main-3');
  });
});
