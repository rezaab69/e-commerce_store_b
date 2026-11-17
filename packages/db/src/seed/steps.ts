import type { SeedStep } from './seed.ts';

/**
 * The seed steps of `pnpm db:seed`, in order. Phases append theirs: the demo organization, stores
 * and users (P1.9.2), then catalogs and the large store of testing strategy §7.
 */
export const SEED_STEPS: readonly SeedStep[] = Object.freeze([]);
