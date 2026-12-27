import type { Uuid } from '@sb/core';
import { expect, it } from 'vitest';

import { createTipsToken, readTipsToken } from './tips-token.ts';

const OLD = `old:${'11'.repeat(32)}`;
const NEW = `new:${'22'.repeat(32)}`;
const ADA = '0193b6d4-0000-7000-8000-00000000aaaa' as Uuid;

it('names the account it was made for, also after a new key', () => {
  const token = createTipsToken(OLD, ADA);
  expect(readTipsToken(OLD, token)).toBe(ADA);
  expect(readTipsToken(`${NEW},${OLD}`, token)).toBe(ADA);
});

it('is worth nothing under another key, or changed', () => {
  const token = createTipsToken(OLD, ADA);
  expect(readTipsToken(NEW, token)).toBeNull();
  expect(readTipsToken(OLD, `${token.slice(0, -2)}AA`)).toBeNull();
  expect(readTipsToken(OLD, token.split('.')[0] ?? '')).toBeNull();
  expect(readTipsToken(OLD, '')).toBeNull();
});
