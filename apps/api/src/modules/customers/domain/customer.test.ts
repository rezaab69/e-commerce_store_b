import { CUSTOMER_ADDRESSES_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  ADDRESSES_MAX,
  answerConsent,
  becomesDefault,
  defaultAfterRemoval,
  NEVER_ASKED,
  normalizeEmail,
  signedInState,
  stateWhenDisabled,
} from './customer.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const LATER = new Date('2026-12-23T10:00:00.000Z');
const id = (digit: number) => `0193a9c4-1a2b-7c3d-8e4f-00000000000${String(digit)}` as Uuid;

describe('consent to marketing (CUS-003)', () => {
  it('is recorded with its time and source, and so is its withdrawal', () => {
    const given = answerConsent(NEVER_ASKED, true, 'checkout', NOW);
    expect(given).toEqual({ accepted: true, changedAt: NOW, source: 'checkout' });

    expect(answerConsent(given, false, 'account', LATER)).toEqual({
      accepted: false,
      changedAt: LATER,
      source: 'account',
    });
  });

  it('keeps the time of the decision when the same answer is given again', () => {
    const given = answerConsent(NEVER_ASKED, true, 'checkout', NOW);

    expect(answerConsent(given, true, 'admin', LATER)).toBe(given);
    expect(answerConsent(NEVER_ASKED, false, 'admin', NOW)).toBe(NEVER_ASKED);
  });
});

describe('a customer (CUS-001)', () => {
  it('is known by the email however it is typed', () => {
    expect(normalizeEmail('  Ada@Example.TEST ')).toBe('ada@example.test');
  });

  it('is registered by signing in, unless disabled or erased', () => {
    expect(signedInState('guest')).toBe('registered');
    expect(signedInState('registered')).toBe('registered');
    expect(signedInState('disabled')).toBeNull();
    expect(signedInState('erased')).toBeNull();
  });

  it('is disabled and enabled by staff', () => {
    expect(stateWhenDisabled('registered', true)).toBe('disabled');
    expect(stateWhenDisabled('disabled', false)).toBe('guest');
    expect(stateWhenDisabled('registered', false)).toBe('registered');
  });
});

describe('a customer’s addresses', () => {
  const first = { id: id(1), isDefault: true, createdAt: NOW };
  const second = { id: id(2), isDefault: false, createdAt: LATER };
  const third = { id: id(3), isDefault: false, createdAt: new Date('2026-12-24T10:00:00.000Z') };

  it('have a default from the first on', () => {
    expect(becomesDefault([], false)).toBe(true);
    expect(becomesDefault([first], false)).toBe(false);
    expect(becomesDefault([first], true)).toBe(true);
  });

  it('pass the default to the oldest left when it goes', () => {
    expect(defaultAfterRemoval([third, second, first], first.id)).toBe(second.id);
    expect(defaultAfterRemoval([first, second], second.id)).toBeNull();
    expect(defaultAfterRemoval([first], first.id)).toBeNull();
  });

  it('are as many as the contract says', () => {
    expect(ADDRESSES_MAX).toBe(CUSTOMER_ADDRESSES_MAX);
  });
});
