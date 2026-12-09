import { demoSeed, type DemoSeedSettings } from './demo.ts';
import { largeCatalogSeed } from './large-catalog.ts';
import type { SeedStep } from './seed.ts';

/**
 * The seed steps of `pnpm db:seed`, in order. Phases append theirs: the demo organization, stores
 * and users (P1.9.2), then catalogs and the large store of testing strategy §7.
 */
export function seedSteps(settings: DemoSeedSettings): readonly SeedStep[] {
  return Object.freeze([demoSeed(settings), largeCatalogSeed()]);
}
