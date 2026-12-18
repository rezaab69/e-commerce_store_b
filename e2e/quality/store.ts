// The store the quality gates measure (P3-WP10), as the setup wrote it to `.quality/store.json`:
// read by the budgets, the web vitals check and Lighthouse.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The output of the quality gates, kept by CI: the store, the budgets and Lighthouse's reports. */
export const QUALITY_DIR = fileURLToPath(new URL('../.quality/', import.meta.url));
const STORE_FILE = `${QUALITY_DIR}store.json`;

/** A page of each template the reference theme renders on a store, by template. */
export type TemplatePaths = Readonly<
  Record<
    'index' | 'product' | 'collection' | 'list-collections' | 'search' | 'cart' | '404',
    string
  >
>;

export interface QualityStore {
  readonly handle: string;
  readonly paths: TemplatePaths;
}

export function writeQualityStore(store: QualityStore): void {
  mkdirSync(QUALITY_DIR, { recursive: true });
  writeFileSync(STORE_FILE, `${JSON.stringify(store, null, 2)}\n`);
}

export function readQualityStore(): QualityStore {
  return JSON.parse(readFileSync(STORE_FILE, 'utf8')) as QualityStore;
}
