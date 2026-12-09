// Rules of a product's own fields (CAT-001, CAT-002) that the contract's shape cannot state: tags
// kept once, and options whose names and values are unique, case aside.
import type { FieldIssue } from '@sb/core';

import type { OptionSpec } from './variant-matrix.ts';

/** Each tag once, case aside, in its first spelling and in the given order. */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const tag of tags) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(tag);
  }
  return kept;
}

/** Names unique among the options, values unique within each option; case aside. */
export function optionIssues(options: readonly OptionSpec[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const names = new Set<string>();
  options.forEach((option, index) => {
    const name = option.name.toLowerCase();
    if (names.has(name)) {
      issues.push({
        path: `options[${String(index)}].name`,
        code: 'duplicate',
        message: 'Another option has this name.',
      });
    }
    names.add(name);
    const values = new Set<string>();
    option.values.forEach((value, valueIndex) => {
      const key = value.toLowerCase();
      if (values.has(key)) {
        issues.push({
          path: `options[${String(index)}].values[${String(valueIndex)}]`,
          code: 'duplicate',
          message: 'The option has this value already.',
        });
      }
      values.add(key);
    });
  });
  return issues;
}
