/**
 * The API contract diff (API design §9, infrastructure §6.1): the OpenAPI document of every surface
 * (`pnpm openapi`, `<surface>.json`) is compared with the one generated from the base of the
 * change. Within a major version, changes are additive only.
 */
export interface ContractPlan {
  /** Surfaces on both sides, compared for breaking changes. */
  readonly compared: readonly string[];
  /** New surfaces, which break no client. */
  readonly added: readonly string[];
  /** Surfaces that disappeared, which breaks every client of them. */
  readonly removed: readonly string[];
}

function surfaces(files: readonly string[]): Set<string> {
  return new Set(
    files.filter((file) => file.endsWith('.json')).map((file) => file.slice(0, -'.json'.length)),
  );
}

export function planContractDiff(
  baseFiles: readonly string[],
  headFiles: readonly string[],
): ContractPlan {
  const base = surfaces(baseFiles);
  const head = surfaces(headFiles);
  const sorted = (values: Iterable<string>): string[] => [...values].sort();
  return {
    compared: sorted([...base].filter((surface) => head.has(surface))),
    added: sorted([...head].filter((surface) => !base.has(surface))),
    removed: sorted([...base].filter((surface) => !head.has(surface))),
  };
}
