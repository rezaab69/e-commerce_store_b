import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { closedAtOf, isAsReported } from './dispute.ts';

const early = new Date('2026-12-20T10:00:00.000Z');
const late = new Date('2026-12-29T10:00:00.000Z');

describe('disputes (PAY-010)', () => {
  it('close when the bank decides, and open again when it looks again', () => {
    expect(closedAtOf('needs_response', null, late)).toBeNull();
    expect(closedAtOf('lost', null, late)).toBe(late);
    expect(closedAtOf('won', early, late)).toBe(early);
    expect(closedAtOf('under_review', early, late)).toBeNull();
  });

  it('are news only when something of them changed', () => {
    const known = {
      status: 'needs_response',
      reason: 'fraudulent',
      amount: money(100, 'EUR'),
      respondBy: early,
    } as const;
    expect(isAsReported(known, { ...known, respondBy: new Date(early) })).toBe(true);
    for (const change of [
      { status: 'lost' as const },
      { reason: 'other' as const },
      { amount: money(50, 'EUR') },
      { respondBy: null },
      { respondBy: late },
    ]) {
      expect(isAsReported(known, { ...known, ...change })).toBe(false);
    }
  });
});
