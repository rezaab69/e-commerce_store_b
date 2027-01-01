// The editor's changes to a template's structure (P5.2.3, P5.2.4; storefront §12.6): adding,
// removing, duplicating, hiding, naming and moving sections and blocks, each as the JSON Patch
// that is saved and undone. What the theme does not allow is refused here for the same reasons the
// validator would refuse it on the server; `structure.test.ts` holds the two together.
import type { JsonPatch } from '@sb/core';

import { DEFAULT_TEMPLATE_LIMITS } from './limits.ts';
import { templateTypeOf } from './template.ts';
import { placeAllows, pointer } from './validate.ts';

/** A manifest, as far as structure goes. */
export interface StructureManifest {
  readonly sections: Readonly<
    Record<
      string,
      {
        readonly blocks: readonly string[];
        readonly maxBlocks: number | null;
        readonly maxPerTemplate: number | null;
        readonly templates: readonly string[] | null;
        readonly presets: readonly {
          readonly name: string;
          readonly settings: Readonly<Record<string, unknown>>;
          readonly blocks: readonly {
            readonly type: string;
            readonly settings: Readonly<Record<string, unknown>>;
          }[];
        }[];
      }
    >
  >;
  readonly blocks: Readonly<Record<string, { readonly limit: number | null }>>;
}

interface StructureInstance {
  readonly type: string;
  readonly name?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Not to be changed, moved or removed until it is unlocked (P5-WP11). */
  readonly locked?: boolean | undefined;
  readonly settings?: Readonly<Record<string, unknown>> | undefined;
  readonly style?: Readonly<Record<string, unknown>> | undefined;
}

/** A template document, as far as structure goes. */
export interface StructureDocument {
  readonly sections: Readonly<
    Record<
      string,
      StructureInstance & {
        readonly blocks?: Readonly<Record<string, StructureInstance>> | undefined;
        readonly blockOrder?: readonly string[] | undefined;
      }
    >
  >;
  readonly order: readonly string[];
}

/** A section, or a block in one. */
export interface ElementRef {
  readonly sectionId: string;
  readonly blockId: string | null;
}

/** Why something cannot be added, and the most there can be; the codes are the validator's. */
export interface Refusal {
  readonly code: 'too_many_sections' | 'too_many_blocks' | 'too_many_of_type';
  readonly maximum: number;
}

/** A change, and the element it is about. */
export interface StructureChange {
  readonly patch: JsonPatch;
  readonly element: ElementRef;
}

export interface AddableSection {
  readonly type: string;
  /** Its presets' names; none for a type to add with its defaults. */
  readonly presets: readonly string[];
  readonly refusal: Refusal | null;
}

/** Whether an element, or the section it is in, is locked. */
export function isLocked(
  { sections }: StructureDocument,
  { sectionId, blockId }: ElementRef,
): boolean {
  const section = sections[sectionId];
  return (
    section?.locked === true || (blockId !== null && section?.blocks?.[blockId]?.locked === true)
  );
}

const countOf = (instances: Readonly<Record<string, StructureInstance>>, type: string): number =>
  Object.values(instances).filter((instance) => instance.type === type).length;

function sectionRefusal(
  { sections }: StructureDocument,
  manifest: StructureManifest,
  type: string,
): Refusal | null {
  const mostOfType = manifest.sections[type]?.maxPerTemplate ?? null;
  if (mostOfType !== null && countOf(sections, type) >= mostOfType) {
    return { code: 'too_many_of_type', maximum: mostOfType };
  }
  const most = DEFAULT_TEMPLATE_LIMITS.sectionsPerTemplate;
  return Object.keys(sections).length >= most ? { code: 'too_many_sections', maximum: most } : null;
}

function blockRefusal(
  section: StructureDocument['sections'][string],
  manifest: StructureManifest,
  type: string,
): Refusal | null {
  const blocks = section.blocks ?? {};
  const mostOfType = manifest.blocks[type]?.limit ?? null;
  if (mostOfType !== null && countOf(blocks, type) >= mostOfType) {
    return { code: 'too_many_of_type', maximum: mostOfType };
  }
  const most = Math.min(
    manifest.sections[section.type]?.maxBlocks ?? Infinity,
    DEFAULT_TEMPLATE_LIMITS.blocksPerSection,
  );
  return Object.keys(blocks).length >= most ? { code: 'too_many_blocks', maximum: most } : null;
}

/** The section types that may go in the template `key`, each with why it cannot be added now. */
export function sectionChoices(
  document: StructureDocument,
  manifest: StructureManifest,
  key: string,
): AddableSection[] {
  const place = templateTypeOf(key);
  if (place === null) return [];
  return Object.entries(manifest.sections)
    .filter(([, { templates }]) => placeAllows(templates, place))
    .map(([type, { presets }]) => ({
      type,
      presets: presets.map(({ name }) => name),
      refusal: sectionRefusal(document, manifest, type),
    }));
}

/** The block types a section accepts, each with why it cannot be added now. */
export function blockChoices(
  document: StructureDocument,
  manifest: StructureManifest,
  sectionId: string,
): { readonly type: string; readonly refusal: Refusal | null }[] {
  const section = document.sections[sectionId];
  if (section === undefined) return [];
  return (manifest.sections[section.type]?.blocks ?? [])
    .filter((type) => manifest.blocks[type] !== undefined)
    .map((type) => ({ type, refusal: blockRefusal(section, manifest, type) }));
}

const settingsOf = (settings: Readonly<Record<string, unknown>>) =>
  Object.keys(settings).length === 0 ? {} : { settings };

/** The position after `id`, or at the end. */
function positionAfter(order: readonly string[], id: string | null): number {
  const index = id === null ? -1 : order.indexOf(id);
  return index === -1 ? order.length : index + 1;
}

/**
 * Adds a section as its preset at position `preset` describes, or with its defaults when it has
 * none, after the section `after`, or last. `null` when the theme does not allow it.
 */
export function addSection(
  document: StructureDocument,
  manifest: StructureManifest,
  {
    key,
    type,
    preset = 0,
    after,
    nextId,
  }: {
    readonly key: string;
    readonly type: string;
    readonly preset?: number;
    readonly after: string | null;
    readonly nextId: () => string;
  },
): StructureChange | null {
  const choice = sectionChoices(document, manifest, key).find((each) => each.type === type);
  if (choice?.refusal !== null) return null;
  const { settings = {}, blocks = [] } = manifest.sections[type]?.presets[preset] ?? {};
  const instances = blocks.map(
    (block) => [nextId(), { type: block.type, ...settingsOf(block.settings) }] as const,
  );
  const sectionId = nextId();
  const section = {
    type,
    ...settingsOf(settings),
    ...(instances.length === 0
      ? {}
      : { blocks: Object.fromEntries(instances), blockOrder: instances.map(([id]) => id) }),
  };
  return {
    element: { sectionId, blockId: null },
    patch: [
      { op: 'add', path: pointer('sections', sectionId), value: section },
      {
        op: 'add',
        path: pointer('order', positionAfter(document.order, after)),
        value: sectionId,
      },
    ],
  };
}

function insertBlock(
  document: StructureDocument,
  sectionId: string,
  block: unknown,
  after: string | null,
  blockId: string,
): StructureChange {
  const { blocks, blockOrder } = document.sections[sectionId] ?? {};
  return {
    element: { sectionId, blockId },
    patch: [
      ...(blocks === undefined
        ? [{ op: 'add' as const, path: pointer('sections', sectionId, 'blocks'), value: {} }]
        : []),
      ...(blockOrder === undefined
        ? [{ op: 'add' as const, path: pointer('sections', sectionId, 'blockOrder'), value: [] }]
        : []),
      { op: 'add', path: pointer('sections', sectionId, 'blocks', blockId), value: block },
      {
        op: 'add',
        path: pointer('sections', sectionId, 'blockOrder', positionAfter(blockOrder ?? [], after)),
        value: blockId,
      },
    ],
  };
}

/** Adds a block with its defaults after the block `after`, or last; `null` when not allowed. */
export function addBlock(
  document: StructureDocument,
  manifest: StructureManifest,
  {
    sectionId,
    type,
    after,
    nextId,
  }: {
    readonly sectionId: string;
    readonly type: string;
    readonly after: string | null;
    readonly nextId: () => string;
  },
): StructureChange | null {
  const choice = blockChoices(document, manifest, sectionId).find((each) => each.type === type);
  if (choice?.refusal !== null || isLocked(document, { sectionId, blockId: null })) return null;
  return insertBlock(document, sectionId, { type }, after, nextId());
}

export function instanceOf(
  document: StructureDocument,
  { sectionId, blockId }: ElementRef,
): StructureInstance | undefined {
  const section = document.sections[sectionId];
  return blockId === null ? section : section?.blocks?.[blockId];
}

export function pathTo(
  { sectionId, blockId }: ElementRef,
  ...rest: readonly (string | number)[]
): string {
  return blockId === null
    ? pointer('sections', sectionId, ...rest)
    : pointer('sections', sectionId, 'blocks', blockId, ...rest);
}

/** The order array an element is in, its path, and the element's place in it. */
function placeOf(document: StructureDocument, { sectionId, blockId }: ElementRef) {
  const order =
    blockId === null ? document.order : (document.sections[sectionId]?.blockOrder ?? []);
  const path = blockId === null ? pointer('order') : pointer('sections', sectionId, 'blockOrder');
  return { order, path, index: order.indexOf(blockId ?? sectionId) };
}

/** Why an element cannot be duplicated; `null` when it can. */
export function duplicateRefusal(
  document: StructureDocument,
  manifest: StructureManifest,
  { sectionId, blockId }: ElementRef,
): Refusal | null {
  const section = document.sections[sectionId];
  if (section === undefined) return null;
  if (blockId === null) return sectionRefusal(document, manifest, section.type);
  const block = section.blocks?.[blockId];
  return block === undefined ? null : blockRefusal(section, manifest, block.type);
}

/** A copy is there to be changed, whatever it was made of. */
export function unlocked<T extends { readonly locked?: boolean | undefined }>(
  instance: T,
): Omit<T, 'locked'> {
  const kept = Object.entries(instance).filter(([key]) => key !== 'locked');
  return Object.fromEntries(kept) as Omit<T, 'locked'>;
}

/** Puts a copy of an element after it, a section's blocks under identifiers of their own. */
export function duplicateElement(
  document: StructureDocument,
  manifest: StructureManifest,
  element: ElementRef,
  nextId: () => string,
): StructureChange | null {
  const instance = instanceOf(document, element);
  if (instance === undefined || duplicateRefusal(document, manifest, element) !== null) return null;
  const { sectionId, blockId } = element;
  if (blockId !== null) {
    return isLocked(document, { sectionId, blockId: null })
      ? null
      : insertBlock(document, sectionId, unlocked(instance), blockId, nextId());
  }

  const { blocks, blockOrder } = document.sections[sectionId] ?? {};
  const ids = new Map(Object.keys(blocks ?? {}).map((id) => [id, nextId()]));
  const copyId = nextId();
  const copy = {
    ...unlocked(instance),
    ...(blocks === undefined
      ? {}
      : {
          blocks: Object.fromEntries(
            Object.entries(blocks).map(([id, block]) => [ids.get(id) ?? id, block]),
          ),
        }),
    ...(blockOrder === undefined ? {} : { blockOrder: blockOrder.map((id) => ids.get(id) ?? id) }),
  };
  return {
    element: { sectionId: copyId, blockId: null },
    patch: [
      { op: 'add', path: pointer('sections', copyId), value: copy },
      {
        op: 'add',
        path: pointer('order', positionAfter(document.order, sectionId)),
        value: copyId,
      },
    ],
  };
}

/** Removes an element; `null` when it is not there. */
export function removeElement(
  document: StructureDocument,
  element: ElementRef,
): StructureChange | null {
  if (instanceOf(document, element) === undefined || isLocked(document, element)) return null;
  const { path, index } = placeOf(document, element);
  return {
    element,
    patch: [
      ...(index === -1 ? [] : [{ op: 'remove' as const, path: `${path}/${String(index)}` }]),
      { op: 'remove', path: pathTo(element) },
    ],
  };
}

/** Moves an element to position `to` among its siblings; `null` when it stays where it is. */
export function moveElement(
  document: StructureDocument,
  element: ElementRef,
  to: number,
): StructureChange | null {
  const { order, path, index } = placeOf(document, element);
  if (index === -1 || to === index || to < 0 || to >= order.length) return null;
  if (isLocked(document, element)) return null;
  return {
    element,
    patch: [{ op: 'move', from: `${path}/${String(index)}`, path: `${path}/${String(to)}` }],
  };
}

/** Sets an optional member of an element, or takes it away with `undefined`. */
function setMember(
  document: StructureDocument,
  element: ElementRef,
  member: 'name' | 'disabled' | 'locked',
  value: string | true | undefined,
): StructureChange | null {
  const current = instanceOf(document, element);
  if (current === undefined || current[member] === value) return null;
  // A lock can be opened; nothing else of what is locked changes.
  const holder = { ...element, blockId: null };
  if (isLocked(document, member === 'locked' && element.blockId !== null ? holder : element)) {
    if (member !== 'locked' || element.blockId !== null) return null;
  }
  const path = pathTo(element, member);
  return {
    element,
    // `add` replaces a member that is there.
    patch: [value === undefined ? { op: 'remove', path } : { op: 'add', path, value }],
  };
}

/** Hides an element from shoppers, or shows it; `null` when it is so already. */
export function setElementHidden(
  document: StructureDocument,
  element: ElementRef,
  hidden: boolean,
): StructureChange | null {
  return setMember(document, element, 'disabled', hidden ? true : undefined);
}

/** Keeps an element as it is until it is unlocked; `null` when it is so already. */
export function setElementLocked(
  document: StructureDocument,
  element: ElementRef,
  locked: boolean,
): StructureChange | null {
  return setMember(document, element, 'locked', locked ? true : undefined);
}

/** Names an element for the editor; an empty name gives it the theme's again. */
export function renameElement(
  document: StructureDocument,
  element: ElementRef,
  name: string,
): StructureChange | null {
  const trimmed = name.trim();
  return setMember(document, element, 'name', trimmed === '' ? undefined : trimmed);
}

/**
 * The change that stores `value` as the setting `key` of the stored settings at `path`, or stores
 * nothing for it with `undefined`, which gives it the theme's default; `null` when it is so already.
 */
export function settingPatch(
  settings: Readonly<Record<string, unknown>> | undefined,
  path: string,
  key: string,
  value: unknown,
): JsonPatch | null {
  const at = `${path}${pointer(key)}`;
  const stored = settings !== undefined && Object.hasOwn(settings, key) ? settings[key] : undefined;
  if (JSON.stringify(stored) === JSON.stringify(value)) return null;
  if (value === undefined) return [{ op: 'remove', path: at }];
  return settings === undefined
    ? [{ op: 'add', path, value: { [key]: value } }]
    : [{ op: 'add', path: at, value }];
}

/** Stores a setting of an element (`settingPatch`); `null` when nothing changes. */
export function changeSetting(
  document: StructureDocument,
  element: ElementRef,
  key: string,
  value: unknown,
): StructureChange | null {
  const instance = instanceOf(document, element);
  if (instance === undefined || isLocked(document, element)) return null;
  const patch = settingPatch(instance.settings, pathTo(element, 'settings'), key, value);
  return patch === null ? null : { element, patch };
}
