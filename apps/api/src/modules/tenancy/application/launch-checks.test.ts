import { LAUNCH_CHECKS, SETUP_SUGGESTIONS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { LaunchChecks } from './launch-checks.ts';

const STORE = {
  id: '0197a000-0000-7000-8000-000000000001' as Uuid,
  countryCode: 'DE',
  currencyCode: 'EUR',
};

describe('launch checks (TEN-008)', () => {
  it('answer in one order, whatever the order modules registered them in', async () => {
    const checks = new LaunchChecks();
    for (const name of LAUNCH_CHECKS.toReversed()) {
      checks.register(name, ({ countryCode }) =>
        Promise.resolve(name === 'shipping' && countryCode === 'DE'),
      );
    }

    expect(await checks.run(STORE)).toEqual(
      LAUNCH_CHECKS.map((check) => ({ check, passed: check === 'shipping' })),
    );
  });

  it('refuse a second check of a name, and to answer without one of them', async () => {
    const checks = new LaunchChecks();
    const passes = () => Promise.resolve(true);
    checks.register('products', passes);

    expect(() => {
      checks.register('products', passes);
    }).toThrow('Two launch checks');
    await expect(checks.run(STORE)).rejects.toThrow('No module registered');
  });

  it('answer what the setup guide suggests, in one order, each registered once', async () => {
    const checks = new LaunchChecks();
    for (const name of SETUP_SUGGESTIONS.toReversed()) {
      checks.suggest(name, () => Promise.resolve(name === 'theme'));
    }
    expect(await checks.suggestions(STORE)).toEqual([
      { suggestion: 'theme', done: true },
      { suggestion: 'domain', done: false },
    ]);
    expect(() => {
      checks.suggest('theme', () => Promise.resolve(true));
    }).toThrow('Two setup suggestions');
    await expect(new LaunchChecks().suggestions(STORE)).rejects.toThrow('No module registered');
  });
});
