// The steps of provisioning (P1.2.4). Tenancy's own come first; modules of higher tiers, which
// tenancy cannot import, register theirs when the application starts (inventory's default
// location, P2-WP3; menus and a theme later). Steps are idempotent, so the order only matters
// where one step reads what another wrote.
import { invariant } from '@sb/core';

import type { ProvisioningStep } from './ports.ts';

export class ProvisioningSteps implements Iterable<ProvisioningStep> {
  readonly #steps: ProvisioningStep[];

  constructor(own: readonly ProvisioningStep[]) {
    this.#steps = [];
    for (const step of own) this.register(step);
  }

  register(step: ProvisioningStep): void {
    invariant(
      !this.#steps.some(({ key }) => key === step.key),
      `Two provisioning steps are named ${step.key}`,
    );
    this.#steps.push(step);
  }

  [Symbol.iterator](): Iterator<ProvisioningStep> {
    return this.#steps[Symbol.iterator]();
  }
}
