import { gzipSync } from 'node:zlib';

import { z } from 'zod';

/** A limit on the JavaScript a page needs before it can render (NFR-PERF-05, NFR-PERF-06). */
export interface Budget {
  readonly name: string;
  /** The requirement the budget enforces. */
  readonly requirement: string;
  /** The build output, relative to the repository root; its Vite manifest is in `.vite/`. */
  readonly directory: string;
  readonly maxGzipBytes: number;
}

export interface BudgetResult {
  readonly budget: Budget;
  readonly files: readonly { file: string; gzipBytes: number }[];
  readonly totalGzipBytes: number;
  readonly passed: boolean;
}

const manifestSchema = z.record(
  z.string(),
  z.looseObject({
    file: z.string(),
    isEntry: z.boolean().optional(),
    imports: z.array(z.string()).optional(),
  }),
);

/**
 * The JavaScript files loaded before the first render: every entry of a Vite manifest
 * (`build.manifest`) and, transitively, what it imports statically. Chunks imported dynamically,
 * such as routes split by the router, load later and do not count.
 */
export function initialJavaScript(manifest: unknown): string[] {
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success) throw new Error(`Unexpected Vite manifest: ${parsed.error.message}`);
  const chunks = parsed.data;
  const entries = Object.keys(chunks).filter((key) => chunks[key]?.isEntry === true);
  if (entries.length === 0) throw new Error('The Vite manifest has no entry to measure');

  const visited = new Set<string>();
  const files: string[] = [];
  const visit = (key: string): void => {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = chunks[key];
    if (chunk === undefined) {
      throw new Error(`The Vite manifest lists an import it does not contain: ${key}`);
    }
    if (chunk.file.endsWith('.js')) files.push(chunk.file);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  for (const entry of entries) visit(entry);
  return files;
}

/** Measures the initial JavaScript of a build, compressed as a server would send it. */
export function measureBudget(
  budget: Budget,
  manifest: unknown,
  readFile: (file: string) => Buffer,
): BudgetResult {
  const files = initialJavaScript(manifest).map((file) => ({
    file,
    gzipBytes: gzipSync(readFile(file)).byteLength,
  }));
  const totalGzipBytes = files.reduce((sum, { gzipBytes }) => sum + gzipBytes, 0);
  return { budget, files, totalGzipBytes, passed: totalGzipBytes <= budget.maxGzipBytes };
}

function kilobytes(bytes: number): string {
  return `${Number((bytes / 1000).toFixed(1))} kB`;
}

export function formatBudgetResult(result: BudgetResult): string {
  const { budget, totalGzipBytes } = result;
  const verdict = result.passed
    ? 'within budget'
    : `over budget by ${kilobytes(totalGzipBytes - budget.maxGzipBytes)}`;
  return [
    `${budget.name} (${budget.requirement}): ${kilobytes(totalGzipBytes)} of ${kilobytes(budget.maxGzipBytes)} gzip — ${verdict}`,
    ...result.files.map(({ file, gzipBytes }) => `  ${kilobytes(gzipBytes)}  ${file}`),
  ].join('\n');
}
