// `pnpm flags`: how platform staff switch features without a release (PLT-005) until the platform
// console exists (P7). Each change is audited, and every running process drops its cached flags.
import { decodeTypeId, ID_PREFIXES, isUuid, type Uuid } from '@sb/core';

import type { FlagRules } from '../domain/flag-rules.ts';
import type { FlagAdmin, FlagView } from '../application/flag-admin.ts';

export const FLAGS_USAGE = `Usage: pnpm flags <command>
  list                          every flag, its state and who it is on for
  set <key> [options]           creates or changes a flag; a new flag starts off
    --on | --off                switches it (off is a kill switch for everyone)
    --description <text>        what it gates; required for a new flag
    --everyone                  on for everyone while on (removes the rules below)
    --stores <id,…> | none      on for these stores (store_… or UUID)
    --percentage <0-100>        on for this share of stores
    --staff | --no-staff        on for platform staff, or not
  remove <key>                  deletes a flag whose feature is released`;

export interface FlagsCommandDependencies {
  readonly admin: Pick<FlagAdmin, 'list' | 'set' | 'remove'>;
  /** Who runs the command, for the audit log. */
  readonly operator: string;
  readonly print: (line: string) => void;
}

function describeRules(rules: FlagView['rules']): string {
  if (rules === null) return 'everyone';
  if (rules === 'invalid') return 'invalid rules (off)';
  const audiences = [
    ...(rules.stores === undefined || rules.stores.length === 0
      ? []
      : [`${String(rules.stores.length)} store(s)`]),
    ...(rules.percentage === undefined ? [] : [`${String(rules.percentage)}% of stores`]),
    ...(rules.staff === true ? ['staff'] : []),
  ];
  return audiences.length === 0 ? 'nobody' : audiences.join(', ');
}

function line(flag: FlagView): string {
  const state = flag.enabled ? 'on ' : 'off';
  return `${state}  ${flag.key}  ${describeRules(flag.rules)}  — ${flag.description}`;
}

function storeIdOf(value: string): Uuid | undefined {
  if (isUuid(value)) return value;
  const decoded = decodeTypeId(ID_PREFIXES.store, value);
  return decoded.ok ? decoded.value : undefined;
}

type Parsed =
  | {
      readonly ok: true;
      readonly enabled?: boolean;
      readonly description?: string;
      readonly everyone: boolean;
      readonly rules: FlagRules;
    }
  | { readonly ok: false; readonly message: string };

/** The options of `set`; rules options amend the flag's current rules. */
function parseSetOptions(options: readonly string[]): Parsed {
  let enabled: boolean | undefined;
  let description: string | undefined;
  let everyone = false;
  const rules: { stores?: Uuid[]; percentage?: number; staff?: boolean } = {};
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index] ?? '';
    const value = options[index + 1];
    switch (option) {
      case '--on':
      case '--off':
        enabled = option === '--on';
        break;
      case '--everyone':
        everyone = true;
        break;
      case '--staff':
      case '--no-staff':
        rules.staff = option === '--staff';
        break;
      case '--description':
        if (value === undefined) return { ok: false, message: '--description needs a text' };
        description = value;
        index += 1;
        break;
      case '--percentage': {
        const percentage = Number(value);
        if (
          value === undefined ||
          !Number.isInteger(percentage) ||
          percentage < 0 ||
          percentage > 100
        ) {
          return { ok: false, message: '--percentage needs a whole number from 0 to 100' };
        }
        rules.percentage = percentage;
        index += 1;
        break;
      }
      case '--stores': {
        if (value === undefined) return { ok: false, message: '--stores needs ids or none' };
        const stores = value === 'none' ? [] : value.split(',').map((id) => storeIdOf(id.trim()));
        if (stores.some((id) => id === undefined)) {
          return { ok: false, message: `--stores: not a store id in ${value}` };
        }
        // Verified boundary: none of them is undefined.
        rules.stores = stores as Uuid[];
        index += 1;
        break;
      }
      default:
        return { ok: false, message: `Unknown option ${option}` };
    }
  }
  if (everyone && Object.keys(rules).length > 0) {
    return { ok: false, message: '--everyone cannot be combined with audiences' };
  }
  return {
    ok: true,
    everyone,
    rules,
    ...(enabled === undefined ? {} : { enabled }),
    ...(description === undefined ? {} : { description }),
  };
}

/** The flag's rules after the command's amendments; undefined when it changes none. */
function amendedRules(
  current: FlagView | undefined,
  parsed: Extract<Parsed, { ok: true }>,
): FlagRules | null | undefined {
  if (parsed.everyone) return null;
  if (Object.keys(parsed.rules).length === 0) return undefined;
  const base =
    current === undefined || current.rules === null || current.rules === 'invalid'
      ? {}
      : current.rules;
  const merged: { stores?: readonly Uuid[]; percentage?: number; staff?: boolean } = {
    ...base,
    ...parsed.rules,
  };
  if (merged.stores?.length === 0) delete merged.stores;
  if (merged.staff === false) delete merged.staff;
  return merged;
}

/** Runs one command; returns the process's exit code. */
export async function runFlagsCommand(
  args: readonly string[],
  deps: FlagsCommandDependencies,
): Promise<number> {
  const [command, key, ...options] = args;
  const { admin, operator, print } = deps;
  if (command === undefined || command === 'list') {
    const flags = await admin.list();
    if (flags.length === 0) print('No feature flags.');
    for (const flag of flags) print(line(flag));
    return 0;
  }
  if (command === 'remove' && key !== undefined && options.length === 0) {
    const removed = await admin.remove(key, operator);
    print(removed ? `Removed ${key}.` : `No flag ${key}.`);
    return removed ? 0 : 1;
  }
  if (command === 'set' && key !== undefined) {
    const parsed = parseSetOptions(options);
    if (!parsed.ok) {
      print(parsed.message);
      return 2;
    }
    const current = (await admin.list()).find((flag) => flag.key === key);
    const rules = amendedRules(current, parsed);
    const result = await admin.set({
      key,
      operator,
      ...(parsed.enabled === undefined ? {} : { enabled: parsed.enabled }),
      ...(parsed.description === undefined ? {} : { description: parsed.description }),
      ...(rules === undefined ? {} : { rules }),
    });
    if (!result.ok) {
      for (const issue of result.error.issues) print(`${issue.path}: ${issue.message}`);
      return 1;
    }
    print(line(result.value));
    return 0;
  }
  print(FLAGS_USAGE);
  return 2;
}
