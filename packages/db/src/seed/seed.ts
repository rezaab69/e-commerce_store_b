// The seed framework (`pnpm db:seed`): ordered, idempotent steps that create demo data. Every step
// gets its own fixed clock and its own seeded random source, so it creates the same identifiers on
// every run, whatever the other steps do: a re-run finds its rows and inserts nothing new.
import {
  type Clock,
  createSeededRandom,
  createUuidV7Generator,
  type IdGenerator,
  invariant,
  manualClock,
  type RandomSource,
} from '@sb/core';

import type { SystemDatabase } from '../system.ts';

/** The instant every seed step starts at. */
export const SEED_EPOCH = '2026-01-01T00:00:00.000Z';

export interface SeedContext {
  /** The system data source: seeds create data across stores. */
  readonly db: SystemDatabase;
  readonly clock: Clock;
  readonly random: RandomSource;
  readonly ids: IdGenerator;
}

export interface SeedStep {
  /** Kebab-case; it also seeds the step's random source. */
  readonly name: string;
  /** Must be idempotent: insert … on conflict do nothing, keyed by the deterministic ids. */
  run(context: SeedContext): Promise<void>;
}

export function defineSeed(step: SeedStep): SeedStep {
  invariant(/^[a-z][a-z0-9-]*$/.test(step.name), `Seed step "${step.name}" must be kebab-case`);
  return Object.freeze(step);
}

/** Runs `steps` in order and returns their names. */
export async function runSeeds(steps: readonly SeedStep[], db: SystemDatabase): Promise<string[]> {
  const names = steps.map(({ name }) => name);
  invariant(new Set(names).size === names.length, 'Two seed steps have the same name');
  for (const step of steps) {
    const clock = manualClock(SEED_EPOCH);
    const random = createSeededRandom(`seed:${step.name}`);
    await step.run({ db, clock, random, ids: createUuidV7Generator({ clock, random }) });
  }
  return names;
}
