// Variants and options (CAT-002). A product's variants are combinations of its option values: one
// value of every option, no two variants alike. When the merchant changes the options without
// listing the variants, the variants follow: every combination of the new values, each keeping the
// existing variant it continues (its identifier, SKU and price), so that renaming "Red" or adding
// "XL" loses nothing. Values and option names compare case aside, as merchants expect.
import type { FieldIssue } from '@sb/core';

export interface OptionSpec {
  readonly name: string;
  readonly values: readonly string[];
}

/** What a variant of the new options continues: an existing variant, or nothing (a new one). */
export interface PlannedVariant<Id> {
  readonly from: Id | null;
  readonly optionValues: readonly string[];
}

/** Every combination of the options' values, the first option varying slowest; `[[]]` without. */
export function combinationsOf(options: readonly OptionSpec[]): string[][] {
  let combinations: string[][] = [[]];
  for (const option of options) {
    combinations = combinations.flatMap((prefix) =>
      option.values.map((value) => [...prefix, value]),
    );
  }
  return combinations;
}

/** How many combinations the options make. */
export function combinationCount(options: readonly OptionSpec[]): number {
  return options.reduce((count, option) => count * option.values.length, 1);
}

/** The variant's title: its values joined, or `Default` for a product without options. */
export function variantTitle(optionValues: readonly string[]): string {
  return optionValues.length === 0 ? 'Default' : optionValues.join(' / ');
}

const KEY_SEPARATOR = '\u0000';

function keyOf(values: readonly string[]): string {
  return values.join(KEY_SEPARATOR);
}

/**
 * For each new key, the index of the old key it continues, or `null`. A key continues the same key
 * (case aside); a key left over continues the old key left over at the same place, which is how a
 * rename looks.
 */
function continuations(previous: readonly string[], next: readonly string[]): (number | null)[] {
  const oldKeys = previous.map((key) => key.toLowerCase());
  const pairs: (number | null)[] = next.map(() => null);
  const used = new Set<number>();
  next.forEach((key, index) => {
    const found = oldKeys.indexOf(key.toLowerCase());
    if (found !== -1 && !used.has(found)) {
      pairs[index] = found;
      used.add(found);
    }
  });
  next.forEach((_key, index) => {
    if (pairs[index] === null && index < oldKeys.length && !used.has(index)) {
      pairs[index] = index;
      used.add(index);
    }
  });
  return pairs;
}

/**
 * The variants of `next`: every combination of its values, in order, each continuing the first of
 * `existing` (in their order) that maps onto it. An existing variant maps onto a combination when
 * each of its values continues into the new options; an option that is new gives it its first
 * value; a removed value removes it.
 */
export function followOptions<Id>(
  previous: readonly OptionSpec[],
  next: readonly OptionSpec[],
  existing: readonly { readonly id: Id; readonly optionValues: readonly string[] }[],
): PlannedVariant<Id>[] {
  const optionPairs = continuations(
    previous.map(({ name }) => name),
    next.map(({ name }) => name),
  );
  // For each new option: from an old value (lowercase) to its new spelling.
  const valueMaps = next.map((option, index) => {
    const from = optionPairs[index];
    const map = new Map<string, string>();
    if (from === null || from === undefined) return map;
    const oldValues = previous[from]?.values ?? [];
    continuations(oldValues, option.values).forEach((oldIndex, newIndex) => {
      const oldValue = oldIndex === null ? undefined : oldValues[oldIndex];
      const newValue = option.values[newIndex];
      if (oldValue !== undefined && newValue !== undefined) {
        map.set(oldValue.toLowerCase(), newValue);
      }
    });
    return map;
  });

  const continuing = new Map<string, Id>();
  for (const variant of existing) {
    const values: string[] = [];
    for (const [index, option] of next.entries()) {
      const from = optionPairs[index];
      if (from === null || from === undefined) {
        const first = option.values[0];
        if (first !== undefined) values.push(first);
        continue;
      }
      const old = variant.optionValues[from];
      const value = old === undefined ? undefined : valueMaps[index]?.get(old.toLowerCase());
      if (value === undefined) break;
      values.push(value);
    }
    if (values.length !== next.length) continue;
    const key = keyOf(values);
    if (!continuing.has(key)) continuing.set(key, variant.id);
  }

  return combinationsOf(next).map((optionValues) => ({
    from: continuing.get(keyOf(optionValues)) ?? null,
    optionValues,
  }));
}

/** `values` in the options' own spelling, or `null` when one is not a value of its option. */
export function canonicalValues(
  options: readonly OptionSpec[],
  values: readonly string[],
): string[] | null {
  if (values.length !== options.length) return null;
  const canonical: string[] = [];
  for (const [index, value] of values.entries()) {
    const found = options[index]?.values.find(
      (candidate) => candidate.toLowerCase() === value.toLowerCase(),
    );
    if (found === undefined) return null;
    canonical.push(found);
  }
  return canonical;
}

/**
 * Problems with variants listed by the merchant: more than `max`, more than one without options,
 * values that are not one of each option's, or two variants alike.
 */
export function variantIssues(
  options: readonly OptionSpec[],
  variants: readonly { readonly optionValues: readonly string[] }[],
  max: number,
): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (options.length === 0 && variants.length > 1) {
    return [
      { path: 'variants', code: 'too_big', message: 'A product without options has one variant.' },
    ];
  }
  if (variants.length > max) {
    issues.push({
      path: 'variants',
      code: 'too_big',
      message: `A product has at most ${String(max)} variants.`,
    });
  }
  const seen = new Set<string>();
  variants.forEach((variant, index) => {
    const path = `variants[${String(index)}].optionValues`;
    if (variant.optionValues.length !== options.length) {
      issues.push({
        path,
        code: 'invalid',
        message: `A variant has one value of each of the ${String(options.length)} options.`,
      });
      return;
    }
    const unknown = variant.optionValues.findIndex(
      (value, valueIndex) =>
        options[valueIndex]?.values.some(
          (candidate) => candidate.toLowerCase() === value.toLowerCase(),
        ) !== true,
    );
    if (unknown !== -1) {
      issues.push({
        path: `${path}[${String(unknown)}]`,
        code: 'invalid',
        message: 'Not a value of its option.',
      });
      return;
    }
    const key = keyOf(variant.optionValues.map((value) => value.toLowerCase()));
    if (seen.has(key)) {
      issues.push({ path, code: 'duplicate', message: 'Another variant has these values.' });
    }
    seen.add(key);
  });
  return issues;
}
