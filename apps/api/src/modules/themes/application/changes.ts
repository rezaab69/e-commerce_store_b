// What publishing would change of what shoppers see (P5.4.2): the settings that differ, and of each
// template the sections that were added, removed, changed or moved. Documents are JSON, so equal
// means deeply equal, whatever the order of their members.
import { isDeepStrictEqual } from 'node:util';

import type { TemplateDocument } from '@sb/theme-sdk/document';

import type { JsonObject, TemplateRecord } from './ports.ts';

interface ChangedSection {
  readonly id: string;
  readonly type: string;
  readonly name: string | null;
}

interface TemplateChanges {
  readonly key: string;
  readonly added: readonly ChangedSection[];
  readonly removed: readonly ChangedSection[];
  readonly changed: readonly ChangedSection[];
  readonly reordered: boolean;
}

export interface StateChanges {
  readonly settings: readonly string[];
  readonly templates: readonly TemplateChanges[];
}

/** Settings and templates, as compared and as a revision keeps them. */
export interface ThemeContent {
  readonly settings: JsonObject;
  readonly templates: readonly Pick<TemplateRecord, 'key' | 'document'>[];
}

export function sameContent(a: ThemeContent, b: ThemeContent): boolean {
  const documents = ({ templates }: ThemeContent) =>
    Object.fromEntries(templates.map(({ key, document }) => [key, document]));
  return isDeepStrictEqual(a.settings, b.settings) && isDeepStrictEqual(documents(a), documents(b));
}

type Sections = Pick<TemplateDocument, 'sections' | 'order'>;

const NOTHING: Sections = { sections: {}, order: [] };

function sectionsOf(document: JsonObject | undefined): Sections {
  // Verified boundary: stored templates were validated against the theme's manifest when written.
  return document === undefined ? NOTHING : (document as unknown as TemplateDocument);
}

function templateChanges(
  key: string,
  before: JsonObject | undefined,
  after: JsonObject | undefined,
): TemplateChanges | null {
  if (isDeepStrictEqual(before, after)) return null;
  const [old, now] = [sectionsOf(before), sectionsOf(after)];
  const pick = (from: Sections, wanted: (id: string) => boolean): ChangedSection[] =>
    from.order.flatMap((id) => {
      const section = from.sections[id];
      return section !== undefined && wanted(id)
        ? [{ id, type: section.type, name: section.name ?? null }]
        : [];
    });
  const kept = (order: readonly string[], other: Sections) =>
    order.filter((id) => other.sections[id] !== undefined);
  return {
    key,
    added: pick(now, (id) => old.sections[id] === undefined),
    removed: pick(old, (id) => now.sections[id] === undefined),
    changed: pick(
      now,
      (id) =>
        old.sections[id] !== undefined && !isDeepStrictEqual(old.sections[id], now.sections[id]),
    ),
    reordered: !isDeepStrictEqual(kept(old.order, now), kept(now.order, old)),
  };
}

/** How `after` differs from `before`: settings by key, and the templates that differ, by key. */
export function changesBetween(before: ThemeContent, after: ThemeContent): StateChanges {
  const settings = [...new Set([...Object.keys(before.settings), ...Object.keys(after.settings)])];
  const documents = ({ templates }: ThemeContent) =>
    new Map(templates.map(({ key, document }) => [key, document]));
  const [old, now] = [documents(before), documents(after)];
  return {
    settings: settings
      .filter((key) => !isDeepStrictEqual(before.settings[key], after.settings[key]))
      .sort(),
    templates: [...new Set([...old.keys(), ...now.keys()])].sort().flatMap((key) => {
      const changes = templateChanges(key, old.get(key), now.get(key));
      return changes === null ? [] : [changes];
    }),
  };
}
