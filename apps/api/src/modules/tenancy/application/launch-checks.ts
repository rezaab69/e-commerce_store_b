// Whether a store is ready to launch (P4.11.3; TEN-008). What a check looks at belongs to modules
// that tenancy cannot import: each registers its own when the application starts, as with
// `ProvisioningSteps`. The checks read the store as it is configured now, in its open unit of work.
import {
  LAUNCH_CHECKS,
  type LaunchCheck,
  SETUP_SUGGESTIONS,
  type SetupSuggestion,
} from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';

/** What a check may ask about the store itself. */
interface CheckedStore {
  readonly id: Uuid;
  readonly countryCode: string;
  readonly currencyCode: string;
}

type Check = (store: CheckedStore) => Promise<boolean>;

export class LaunchChecks {
  readonly #checks = new Map<LaunchCheck, Check>();
  readonly #suggestions = new Map<SetupSuggestion, Check>();

  register(name: LaunchCheck, passes: Check): void {
    invariant(!this.#checks.has(name), `Two launch checks are named ${name}`);
    this.#checks.set(name, passes);
  }

  /** Registers what the setup guide suggests, which launching does not need. */
  suggest(name: SetupSuggestion, done: Check): void {
    invariant(!this.#suggestions.has(name), `Two setup suggestions are named ${name}`);
    this.#suggestions.set(name, done);
  }

  /** Every suggestion, in the contract's order. */
  async suggestions(
    store: CheckedStore,
  ): Promise<readonly { readonly suggestion: SetupSuggestion; readonly done: boolean }[]> {
    const results = [];
    for (const suggestion of SETUP_SUGGESTIONS) {
      const done = this.#suggestions.get(suggestion);
      invariant(done !== undefined, `No module registered the setup suggestion ${suggestion}`);
      results.push({ suggestion, done: await done(store) });
    }
    return results;
  }

  /** Every check, in the contract's order. */
  async run(
    store: CheckedStore,
  ): Promise<readonly { readonly check: LaunchCheck; readonly passed: boolean }[]> {
    const results = [];
    // One after the other: a unit of work is one connection, which runs one query at a time.
    for (const check of LAUNCH_CHECKS) {
      const passes = this.#checks.get(check);
      invariant(passes !== undefined, `No module registered the launch check ${check}`);
      results.push({ check, passed: await passes(store) });
    }
    return results;
  }
}
