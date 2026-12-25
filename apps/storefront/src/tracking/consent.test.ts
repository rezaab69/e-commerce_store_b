import { CONSENT_VERSION } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  choiceOf,
  cookieOfChoice,
  isOpen,
  mayTrack,
  QUESTION_VERSION,
  regionOf,
  type VisitorState,
} from './consent.ts';

const ID = '7b0c1a52-3f44-4a4e-9a51-0d1f2f3a4b5c';
const visitor = (over: Partial<VisitorState> = {}): VisitorState => ({
  choice: null,
  region: 'opt_in',
  refusesAll: false,
  ...over,
});

describe('the region of a visitor (SFR-011)', () => {
  it.each(['Europe/Berlin', 'Atlantic/Canary', 'America/Sao_Paulo', 'Asia/Nicosia', 'UTC', ''])(
    'asks first in %s',
    (zone) => {
      expect(regionOf(zone)).toBe('opt_in');
    },
  );

  it.each(['Asia/Tehran', 'America/New_York', 'Australia/Sydney', 'Africa/Lagos'])(
    'lets visitors refuse in %s',
    (zone) => {
      expect(regionOf(zone)).toBe('opt_out');
    },
  );

  it('asks first where a browser does not say', () => {
    expect(regionOf(undefined)).toBe('opt_in');
  });
});

describe('what may run (SFR-011, SFR-012)', () => {
  it('waits for a yes where the law wants one', () => {
    expect(mayTrack('analytics', 'where_required', visitor())).toBe(false);
    expect(isOpen('where_required', visitor())).toBe(true);
    const choice = { id: ID, analytics: true, marketing: false };
    expect(mayTrack('analytics', 'where_required', visitor({ choice }))).toBe(true);
    expect(mayTrack('marketing', 'where_required', visitor({ choice }))).toBe(false);
    expect(isOpen('where_required', visitor({ choice }))).toBe(false);
  });

  it('runs elsewhere until a visitor, or their browser, refuses', () => {
    const elsewhere = visitor({ region: 'opt_out' });
    expect(mayTrack('marketing', 'where_required', elsewhere)).toBe(true);
    expect(isOpen('where_required', elsewhere)).toBe(false);
    expect(mayTrack('marketing', 'everywhere', elsewhere)).toBe(false);
    expect(isOpen('everywhere', elsewhere)).toBe(true);

    const refusing = visitor({ region: 'opt_out', refusesAll: true });
    expect(mayTrack('analytics', 'where_required', refusing)).toBe(false);
    expect(isOpen('everywhere', refusing)).toBe(false);
  });

  it('takes a choice over what the browser says for all sites', () => {
    const choice = { id: ID, analytics: true, marketing: true };
    expect(mayTrack('marketing', 'everywhere', visitor({ refusesAll: true, choice }))).toBe(true);
  });
});

describe('the choice in the browser', () => {
  it('is read as it was written', () => {
    const choice = { id: ID, analytics: true, marketing: false };
    expect(choiceOf(`a=b; sb_consent=${cookieOfChoice(choice)}; c=d`)).toEqual(choice);
  });

  it.each([
    '',
    'sb_consent=',
    `sb_consent=0.11.${ID}`,
    'sb_consent=1.11.x',
    `sb_consent=1.2.${ID}`,
  ])('is open for %s', (cookies) => {
    expect(choiceOf(cookies)).toBeNull();
  });

  it('answers the question the records name', () => {
    expect(QUESTION_VERSION).toBe(CONSENT_VERSION);
  });
});
