import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ProvisioningStep, Store } from './ports.ts';
import { ProvisioningSteps } from './provisioning-steps.ts';

function step(key: string, ran: string[]): ProvisioningStep {
  return {
    key,
    run: () => {
      ran.push(key);
      return Promise.resolve();
    },
  };
}

const store = { id: '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid } as Store;

describe('ProvisioningSteps', () => {
  it('runs the module’s own steps first, then those registered, in order', async () => {
    const ran: string[] = [];
    const steps = new ProvisioningSteps([step('settings', ran), step('counters', ran)]);
    steps.register(step('default-location', ran));

    for (const each of steps) await each.run(store);

    expect(ran).toEqual(['settings', 'counters', 'default-location']);
  });

  it('refuses two steps with one key', () => {
    const steps = new ProvisioningSteps([step('settings', [])]);

    expect(() => {
      steps.register(step('settings', []));
    }).toThrow('Two provisioning steps are named settings');
  });
});
