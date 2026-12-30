// Whether a store's stored design stays valid from one version of a theme to the next (storefront
// §13). Minor and patch versions reach every store by themselves, so they may only add; what takes
// something away, or allows less, needs a new major version and a migration.
import type { SettingDescriptor } from '../settings.ts';
import type { SettingsManifest, ThemeManifest } from './manifest.ts';
import { pointer } from './validate.ts';

export type BreakingChangeCode =
  | 'version_not_raised'
  | 'setting_removed'
  | 'setting_retyped'
  | 'setting_tightened'
  | 'section_removed'
  | 'section_tightened'
  | 'block_removed'
  | 'block_tightened'
  | 'color_scheme_removed';

export interface BreakingChange {
  /** A JSON Pointer into the manifest. */
  readonly path: string;
  readonly code: BreakingChangeCode;
}

type Limit = number | null | undefined;

/** Whether `next` allows less than `previous`; no limit allows everything. */
const lowered = (previous: Limit, next: Limit): boolean =>
  typeof next === 'number' && (typeof previous !== 'number' || next < previous);

const raised = (previous: Limit, next: Limit): boolean =>
  typeof next === 'number' && (typeof previous !== 'number' || next > previous);

const lacks = (previous: readonly string[], next: readonly string[]): boolean =>
  previous.some((value) => !next.includes(value));

function field(descriptor: SettingDescriptor, name: string): unknown {
  return (descriptor as unknown as Readonly<Record<string, unknown>>)[name];
}

function limitOf(descriptor: SettingDescriptor, name: string): Limit {
  const value = field(descriptor, name);
  return typeof value === 'number' ? value : null;
}

/** The step values are counted from the minimum, so both together decide which are on it. */
function offTheGrid(previous: SettingDescriptor, next: SettingDescriptor): boolean {
  const [from, to] = [limitOf(previous, 'step'), limitOf(next, 'step')];
  if (typeof to !== 'number') return false;
  const same = (name: string) => limitOf(previous, name) === limitOf(next, name);
  if (from === to && same('min')) return false;
  if (typeof from !== 'number') return true;
  const onStep = (distance: number) => Math.abs(distance / to - Math.round(distance / to)) < 1e-9;
  const shift = (limitOf(previous, 'min') ?? 0) - (limitOf(next, 'min') ?? 0);
  return !onStep(from) || !onStep(shift);
}

function tightened(previous: SettingDescriptor, next: SettingDescriptor): boolean {
  if (
    lowered(limitOf(previous, 'max'), limitOf(next, 'max')) ||
    lowered(limitOf(previous, 'maxLength'), limitOf(next, 'maxLength')) ||
    raised(limitOf(previous, 'min'), limitOf(next, 'min')) ||
    offTheGrid(previous, next)
  ) {
    return true;
  }
  if ('options' in previous && 'options' in next) {
    const values = ({ options }: typeof previous) => options.map(({ value }) => value);
    return lacks(values(previous), values(next));
  }
  return false;
}

function settingChanges(
  at: readonly string[],
  previous: SettingsManifest,
  next: SettingsManifest,
): BreakingChange[] {
  return Object.entries(previous).flatMap(([key, before]): BreakingChange[] => {
    const path = pointer(...at, key);
    const after = Object.hasOwn(next, key) ? next[key] : undefined;
    if (after === undefined) return [{ path, code: 'setting_removed' }];
    if (after.kind !== before.kind) return [{ path, code: 'setting_retyped' }];
    return tightened(before, after) ? [{ path, code: 'setting_tightened' }] : [];
  });
}

function parts(version: string): readonly number[] {
  return (version.split('-', 1)[0] ?? '').split('.').map(Number);
}

/** Whether `next` is a later version than `previous`; the part after a hyphen is not compared. */
export function isLaterVersion(previous: string, next: string): boolean {
  const [a, b] = [parts(previous), parts(next)];
  const different = a.findIndex((part, index) => part !== b[index]);
  return different !== -1 && (b[different] ?? 0) > (a[different] ?? 0);
}

/**
 * What of `next` breaks designs stored for `previous`, another version of the same major. Between
 * two majors nothing is compared: the migration answers for it, and its result is validated.
 */
export function breakingChanges(previous: ThemeManifest, next: ThemeManifest): BreakingChange[] {
  const changes: BreakingChange[] = [];
  if (JSON.stringify(previous) === JSON.stringify(next)) return changes;
  if (!isLaterVersion(previous.version, next.version)) {
    changes.push({ path: '/version', code: 'version_not_raised' });
  }
  if (previous.major !== next.major) return changes;
  changes.push(...settingChanges(['settings'], previous.settings, next.settings));
  if (lacks(previous.colorSchemes ?? [], next.colorSchemes ?? [])) {
    changes.push({ path: '/colorSchemes', code: 'color_scheme_removed' });
  }
  for (const [type, before] of Object.entries(previous.sections)) {
    const path = pointer('sections', type);
    const after = Object.hasOwn(next.sections, type) ? next.sections[type] : undefined;
    if (after === undefined) {
      changes.push({ path, code: 'section_removed' });
      continue;
    }
    // Without a list a section goes into every template, but into no group.
    const placesLost =
      after.templates !== null &&
      (before.templates === null || lacks(before.templates, after.templates));
    const groupsLost =
      after.templates === null &&
      before.templates?.some((key) => key.startsWith('group.')) === true;
    if (
      placesLost ||
      groupsLost ||
      lacks(before.blocks, after.blocks) ||
      lowered(before.maxBlocks, after.maxBlocks) ||
      lowered(before.maxPerTemplate, after.maxPerTemplate)
    ) {
      changes.push({ path, code: 'section_tightened' });
    }
    changes.push(
      ...settingChanges(['sections', type, 'settings'], before.settings, after.settings),
    );
  }
  for (const [type, before] of Object.entries(previous.blocks)) {
    const path = pointer('blocks', type);
    const after = Object.hasOwn(next.blocks, type) ? next.blocks[type] : undefined;
    if (after === undefined) {
      changes.push({ path, code: 'block_removed' });
      continue;
    }
    if (lowered(before.limit, after.limit)) changes.push({ path, code: 'block_tightened' });
    changes.push(...settingChanges(['blocks', type, 'settings'], before.settings, after.settings));
  }
  return changes;
}
