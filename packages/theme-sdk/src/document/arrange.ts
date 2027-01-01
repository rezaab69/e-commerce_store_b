// The editor's changes to several elements at once, and to how one looks (P5-WP11; ADR-031): what
// is copied and pasted, moved from one section to another, removed, hidden or locked together, and
// an element's own style. Each is one JSON Patch, so that one undo takes it back, and refuses what
// the theme does not allow, as `structure.ts` does.
import type { JsonPatch } from '@sb/core';

import {
  type ElementRef,
  instanceOf,
  isLocked,
  pathTo,
  type Refusal,
  type StructureDocument,
  type StructureManifest,
  unlocked,
} from './structure.ts';
import { DEFAULT_TEMPLATE_LIMITS } from './limits.ts';
import { templateTypeOf } from './template.ts';
import { placeAllows, pointer } from './validate.ts';

type Section = StructureDocument['sections'][string];
type Block = NonNullable<Section['blocks']>[string];

/** Sections, or blocks, as they are copied, saved for later and put in again: in order, no names. */
export type Fragment =
  | { readonly kind: 'sections'; readonly items: readonly Section[] }
  | { readonly kind: 'blocks'; readonly items: readonly Block[] };

/** A change to several elements; those it is about, in order. */
export interface ArrangeChange {
  readonly patch: JsonPatch;
  readonly elements: readonly ElementRef[];
}

/** Why part of a fragment cannot go somewhere. */
export type InsertProblem = Refusal | { readonly code: 'not_allowed_here' };

export interface InsertOutcome {
  /** `null` when nothing of it can be put in. */
  readonly change: ArrangeChange | null;
  /** What was left out, and why: the first reason. */
  readonly left: number;
  readonly problem: InsertProblem | null;
}

/** `elements` in the order of the page, without blocks of a section that is among them. */
export function topmost(
  document: StructureDocument,
  elements: readonly ElementRef[],
): readonly ElementRef[] {
  const has = (sectionId: string, blockId: string | null) =>
    elements.some((it) => it.sectionId === sectionId && it.blockId === blockId);
  return document.order.flatMap((sectionId): ElementRef[] => {
    if (has(sectionId, null)) return [{ sectionId, blockId: null }];
    return (document.sections[sectionId]?.blockOrder ?? [])
      .filter((blockId) => has(sectionId, blockId))
      .map((blockId) => ({ sectionId, blockId }));
  });
}

/** What `elements` are, to be put in elsewhere; `null` for none, or sections and blocks mixed. */
export function fragmentOf(
  document: StructureDocument,
  elements: readonly ElementRef[],
): Fragment | null {
  const picked = topmost(document, elements);
  if (picked.length === 0) return null;
  const sections = picked.filter(({ blockId }) => blockId === null);
  if (sections.length === picked.length) {
    return {
      kind: 'sections',
      items: sections.flatMap(({ sectionId }) => document.sections[sectionId] ?? []),
    };
  }
  if (sections.length > 0) return null;
  return {
    kind: 'blocks',
    items: picked.flatMap(
      ({ sectionId, blockId }) => document.sections[sectionId]?.blocks?.[blockId ?? ''] ?? [],
    ),
  };
}

function insertedAfter(
  order: readonly string[],
  after: string | null,
  ids: readonly string[],
): string[] {
  const index = after === null ? -1 : order.indexOf(after);
  const at = index === -1 ? order.length : index + 1;
  return [...order.slice(0, at), ...ids, ...order.slice(at)];
}

/** The blocks of a section that it still accepts, under identifiers of their own. */
function copiedSection(section: Section, manifest: StructureManifest, nextId: () => string) {
  const { blocks, blockOrder, ...rest } = unlocked(section);
  const accepted = manifest.sections[section.type]?.blocks ?? [];
  const copies = (blockOrder ?? []).flatMap((id) => {
    const block = blocks?.[id];
    return block === undefined || !accepted.includes(block.type)
      ? []
      : [[nextId(), unlocked(block)] as const];
  });
  return copies.length === 0
    ? rest
    : { ...rest, blocks: Object.fromEntries(copies), blockOrder: copies.map(([id]) => id) };
}

const countOf = (instances: Iterable<{ readonly type: string }>, type: string): number =>
  [...instances].filter((instance) => instance.type === type).length;

/**
 * Puts sections in the template `key` after the section `after`, or last, with identifiers of
 * their own. Those the theme or the limits do not allow there are left out.
 */
export function insertSections(
  document: StructureDocument,
  manifest: StructureManifest,
  {
    key,
    items,
    after,
    nextId,
  }: {
    readonly key: string;
    readonly items: readonly Section[];
    readonly after: string | null;
    readonly nextId: () => string;
  },
): InsertOutcome {
  const place = templateTypeOf(key);
  const most = DEFAULT_TEMPLATE_LIMITS.sectionsPerTemplate;
  const present = Object.values(document.sections);
  const added: (readonly [string, Section])[] = [];
  let problem: InsertProblem | null = null;
  for (const section of items) {
    const definition = manifest.sections[section.type];
    const all = [...present, ...added.map(([, it]) => it)];
    const mostOfType = definition?.maxPerTemplate ?? null;
    if (place === null || definition === undefined || !placeAllows(definition.templates, place)) {
      problem ??= { code: 'not_allowed_here' };
    } else if (mostOfType !== null && countOf(all, section.type) >= mostOfType) {
      problem ??= { code: 'too_many_of_type', maximum: mostOfType };
    } else if (all.length >= most) {
      problem ??= { code: 'too_many_sections', maximum: most };
    } else {
      added.push([nextId(), copiedSection(section, manifest, nextId)]);
    }
  }
  const ids = added.map(([id]) => id);
  const change: ArrangeChange | null =
    ids.length === 0
      ? null
      : {
          elements: ids.map((sectionId) => ({ sectionId, blockId: null })),
          patch: [
            ...added.map(([id, value]) => ({
              op: 'add' as const,
              path: pointer('sections', id),
              value,
            })),
            {
              op: 'replace',
              path: pointer('order'),
              value: insertedAfter(document.order, after, ids),
            },
          ],
        };
  return { change, left: items.length - ids.length, problem };
}

/** What a section holds of blocks, made where it has none. */
function blockHolders(section: Section, sectionId: string): JsonPatch {
  return section.blocks === undefined
    ? [{ op: 'add', path: pointer('sections', sectionId, 'blocks'), value: {} }]
    : [];
}

/** Puts blocks in a section after its block `after`, or last; see `insertSections`. */
export function insertBlocks(
  document: StructureDocument,
  manifest: StructureManifest,
  {
    sectionId,
    items,
    after,
    nextId,
  }: {
    readonly sectionId: string;
    readonly items: readonly Block[];
    readonly after: string | null;
    readonly nextId: () => string;
  },
): InsertOutcome {
  const section = document.sections[sectionId];
  const definition = section === undefined ? undefined : manifest.sections[section.type];
  if (section === undefined || definition === undefined || section.locked === true) {
    return { change: null, left: items.length, problem: { code: 'not_allowed_here' } };
  }
  const most = Math.min(definition.maxBlocks ?? Infinity, DEFAULT_TEMPLATE_LIMITS.blocksPerSection);
  const present = Object.values(section.blocks ?? {});
  const added: (readonly [string, Block])[] = [];
  let problem: InsertProblem | null = null;
  for (const block of items) {
    const all = [...present, ...added.map(([, it]) => it)];
    const limit = manifest.blocks[block.type]?.limit ?? null;
    if (!definition.blocks.includes(block.type)) {
      problem ??= { code: 'not_allowed_here' };
    } else if (limit !== null && countOf(all, block.type) >= limit) {
      problem ??= { code: 'too_many_of_type', maximum: limit };
    } else if (all.length >= most) {
      problem ??= { code: 'too_many_blocks', maximum: most };
    } else {
      added.push([nextId(), unlocked(block)]);
    }
  }
  const ids = added.map(([id]) => id);
  const change: ArrangeChange | null =
    ids.length === 0
      ? null
      : {
          elements: ids.map((blockId) => ({ sectionId, blockId })),
          patch: [
            ...blockHolders(section, sectionId),
            ...added.map(([id, value]) => ({
              op: 'add' as const,
              path: pointer('sections', sectionId, 'blocks', id),
              value,
            })),
            {
              // `add` also replaces what is there.
              op: 'add',
              path: pointer('sections', sectionId, 'blockOrder'),
              value: insertedAfter(section.blockOrder ?? [], after, ids),
            },
          ],
        };
  return { change, left: items.length - ids.length, problem };
}

/** Whether a block of one section may go into another. */
export function sectionAccepts(
  document: StructureDocument,
  manifest: StructureManifest,
  sectionId: string,
  blockType: string,
): boolean {
  const section = document.sections[sectionId];
  if (section === undefined || section.locked === true) return false;
  const definition = manifest.sections[section.type];
  if (definition?.blocks.includes(blockType) !== true) return false;
  const present = Object.values(section.blocks ?? {});
  const limit = manifest.blocks[blockType]?.limit ?? null;
  return (
    (limit === null || countOf(present, blockType) < limit) &&
    present.length <
      Math.min(definition.maxBlocks ?? Infinity, DEFAULT_TEMPLATE_LIMITS.blocksPerSection)
  );
}

/** Moves a block into another section of the template, to position `to` among its blocks. */
export function moveBlockTo(
  document: StructureDocument,
  manifest: StructureManifest,
  block: ElementRef,
  { sectionId, to }: { readonly sectionId: string; readonly to: number },
  nextId: () => string,
): ArrangeChange | null {
  const from = document.sections[block.sectionId];
  const target = document.sections[sectionId];
  const { blockId } = block;
  const instance = blockId === null ? undefined : from?.blocks?.[blockId];
  if (blockId === null || instance === undefined || target === undefined) return null;
  if (sectionId === block.sectionId || isLocked(document, block)) return null;
  if (!sectionAccepts(document, manifest, sectionId, instance.type)) return null;
  // The theme's own templates name their blocks alike.
  const id = target.blocks?.[blockId] === undefined ? blockId : nextId();
  const order = target.blockOrder ?? [];
  const at = Math.max(0, Math.min(to, order.length));
  return {
    elements: [{ sectionId, blockId: id }],
    patch: [
      {
        op: 'replace',
        path: pointer('sections', block.sectionId, 'blockOrder'),
        value: (from?.blockOrder ?? []).filter((it) => it !== blockId),
      },
      ...blockHolders(target, sectionId),
      {
        op: 'move',
        from: pathTo(block),
        path: pointer('sections', sectionId, 'blocks', id),
      },
      {
        op: 'add',
        path: pointer('sections', sectionId, 'blockOrder'),
        value: [...order.slice(0, at), id, ...order.slice(at)],
      },
    ],
  };
}

/** Removes several elements, but for those that are locked. */
export function removeElements(
  document: StructureDocument,
  elements: readonly ElementRef[],
): ArrangeChange | null {
  const gone = topmost(document, elements).filter((element) => !isLocked(document, element));
  if (gone.length === 0) return null;
  const sections = new Set(gone.flatMap((it) => (it.blockId === null ? [it.sectionId] : [])));
  const holders = new Set(gone.flatMap((it) => (it.blockId === null ? [] : [it.sectionId])));
  const removed = (sectionId: string, id: string) =>
    gone.some((it) => it.sectionId === sectionId && it.blockId === id);
  return {
    elements: gone,
    patch: [
      ...(sections.size === 0
        ? []
        : [
            {
              op: 'replace' as const,
              path: pointer('order'),
              value: document.order.filter((id) => !sections.has(id)),
            },
          ]),
      ...[...holders].map((sectionId) => ({
        op: 'replace' as const,
        path: pointer('sections', sectionId, 'blockOrder'),
        value: (document.sections[sectionId]?.blockOrder ?? []).filter(
          (id) => !removed(sectionId, id),
        ),
      })),
      ...gone.map((element) => ({ op: 'remove' as const, path: pathTo(element) })),
    ],
  };
}

/** Hides, shows, locks or unlocks several elements; those that are so already stay as they are. */
export function setAll(
  document: StructureDocument,
  elements: readonly ElementRef[],
  member: 'disabled' | 'locked',
  value: boolean,
): ArrangeChange | null {
  const changed = topmost(document, elements).filter((element) => {
    const instance = instanceOf(document, element);
    if (instance === undefined || (instance[member] ?? false) === value) return false;
    if (member === 'disabled') return !isLocked(document, element);
    return element.blockId === null || !isLocked(document, { ...element, blockId: null });
  });
  if (changed.length === 0) return null;
  return {
    elements: changed,
    patch: changed.map((element) =>
      value
        ? { op: 'add', path: pathTo(element, member), value: true }
        : { op: 'remove', path: pathTo(element, member) },
    ),
  };
}

/**
 * Moves sections, or blocks of one section, one place up or down together; they close up around
 * the first of them. `null` at the end of the list, or when one is locked.
 */
export function stepElements(
  document: StructureDocument,
  elements: readonly ElementRef[],
  by: -1 | 1,
): ArrangeChange | null {
  const picked = topmost(document, elements);
  const [first] = picked;
  if (first === undefined || picked.some((element) => isLocked(document, element))) return null;
  const inSection = first.blockId !== null;
  if (
    picked.some((it) =>
      inSection ? it.blockId === null || it.sectionId !== first.sectionId : it.blockId !== null,
    )
  ) {
    return null;
  }
  const order = inSection ? (document.sections[first.sectionId]?.blockOrder ?? []) : document.order;
  const ids = picked.map(({ sectionId, blockId }) => blockId ?? sectionId);
  const moving = new Set(ids);
  const start = order.findIndex((id) => moving.has(id));
  const others = order.filter((id) => !moving.has(id));
  const together = ids.every((id, index) => order[start + index] === id);
  // Those apart come together first, which is a step of its own.
  const at = together ? start + by : start;
  if (at < 0 || at > others.length) return null;
  return {
    elements: picked,
    patch: [
      {
        op: 'replace',
        path: inSection ? pointer('sections', first.sectionId, 'blockOrder') : pointer('order'),
        value: [...others.slice(0, at), ...ids, ...others.slice(at)],
      },
    ],
  };
}

type Members = Readonly<Record<string, unknown>>;

const isMembers = (value: unknown): value is Members =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` at `path` in `members`, or nothing there with `undefined`; without holders left empty. */
function placed(members: Members, path: readonly string[], value: unknown): Members {
  const [key, ...rest] = path;
  if (key === undefined) return members;
  const others = Object.fromEntries(Object.entries(members).filter(([it]) => it !== key));
  const held = members[key];
  const next = rest.length === 0 ? value : placed(isMembers(held) ? held : {}, rest, value);
  const empty =
    next === undefined || (rest.length > 0 && Object.keys(next as Members).length === 0);
  return empty ? others : { ...others, [key]: next };
}

/** The smallest change from the style `before` to `after` of the element at `path`. */
function stylePatch(path: string, before: Members | undefined, after: Members): JsonPatch {
  if (Object.keys(after).length === 0) {
    return before === undefined ? [] : [{ op: 'remove', path }];
  }
  if (before === undefined) return [{ op: 'add', path, value: after }];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key): JsonPatch => {
    const at = `${path}${pointer(key)}`;
    const [old, now] = [before[key], after[key]];
    if (JSON.stringify(old) === JSON.stringify(now)) return [];
    if (now === undefined) return [{ op: 'remove', path: at }];
    return isMembers(old) && isMembers(now) && key !== 'animation'
      ? stylePatch(at, old, now)
      : [{ op: 'add', path: at, value: now }];
  });
}

/**
 * Sets a value of an element's own style, at a path such as `['mobile', 'fontSize']` or
 * `['parts', 'heading', 'base', 'color']`, or takes it away with `undefined`.
 */
export function changeStyle(
  document: StructureDocument,
  element: ElementRef,
  path: readonly string[],
  value: unknown,
): ArrangeChange | null {
  const instance = instanceOf(document, element);
  if (instance === undefined || isLocked(document, element)) return null;
  const patch = stylePatch(
    pathTo(element, 'style'),
    instance.style,
    placed(instance.style ?? {}, path, value),
  );
  return patch.length === 0 ? null : { elements: [element], patch };
}

/** Gives several elements a style as a whole, or none with `undefined`. */
export function replaceStyle(
  document: StructureDocument,
  elements: readonly ElementRef[],
  style: Members | undefined,
): ArrangeChange | null {
  const changed = topmost(document, elements).flatMap((element) => {
    const instance = instanceOf(document, element);
    if (instance === undefined || isLocked(document, element)) return [];
    const patch = stylePatch(pathTo(element, 'style'), instance.style, style ?? {});
    return patch.length === 0 ? [] : [{ element, patch }];
  });
  return changed.length === 0
    ? null
    : {
        elements: changed.map(({ element }) => element),
        patch: changed.flatMap(({ patch }) => patch),
      };
}
