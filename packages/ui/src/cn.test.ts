import { describe, expect, it } from 'vitest';

import { cn } from './cn.ts';

describe('cn', () => {
  it('joins class names and drops falsy values', () => {
    expect(cn('a', false, undefined, null, 'c', { d: true, e: false })).toBe('a c d');
  });

  it('keeps the last of conflicting utilities, including token colors', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4');
    expect(cn('bg-surface', 'bg-accent')).toBe('bg-accent');
    expect(cn('ps-2', 'ps-4')).toBe('ps-4');
  });

  it('keeps utilities that do not conflict', () => {
    expect(cn('text-fg', 'text-sm')).toBe('text-fg text-sm');
    expect(cn('ps-2', 'pe-4')).toBe('ps-2 pe-4');
  });
});
