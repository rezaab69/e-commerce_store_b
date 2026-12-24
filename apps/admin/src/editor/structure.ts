// What the structure pane shows of a template (UX §6.2): its sections in order, each with its
// blocks, named by the merchant or else by the theme.
import { type ManifestSettings, type ManifestStructure, TemplateStructure } from '@sb/contracts';
import type { PreviewTarget } from '@sb/contracts/editor-bridge';

import { labelOf } from '../themes/settings-values.ts';

export interface ThemeText {
  readonly manifest: ManifestStructure;
  /** The theme's own settings and color schemes. */
  readonly theme: ManifestSettings;
  readonly messages: Readonly<Record<string, unknown>>;
}

export interface StructureItem {
  readonly target: PreviewTarget;
  readonly type: string;
  readonly name: string;
  /** What the theme calls its type, when the merchant calls it something else. */
  readonly typeName: string | null;
  readonly hidden: boolean;
}

export interface StructureSection extends StructureItem {
  readonly blocks: readonly StructureItem[];
}

/** What the theme calls a section or block type; one it no longer has keeps its own name. */
export function typeNameIn(
  { manifest, messages }: ThemeText,
  kind: 'sections' | 'blocks',
  type: string,
): string {
  return labelOf(messages, manifest[kind][type]?.name ?? type);
}

/** Documents never change in place, so each is read once, however many parts of the editor ask. */
const read = new WeakMap<object, TemplateStructure | null>();

/** A template's document as far as the editor reads it; `null` when it cannot. */
export function readTemplate(document: unknown): TemplateStructure | null {
  if (typeof document !== 'object' || document === null) return null;
  const known = read.get(document);
  if (known !== undefined) return known;
  const parsed = TemplateStructure.safeParse(document);
  const template = parsed.success ? parsed.data : null;
  read.set(document, template);
  return template;
}

/**
 * The structure of a part without its settings, as text, which stays the same while only settings
 * change: the tree is not rendered again for every letter typed. `null` when the part is unreadable.
 */
export function structureKey(document: unknown): string | null {
  const template = readTemplate(document);
  if (template === null) return null;
  const bare = (instance: object): object => ({ ...instance, settings: undefined });
  const sections = Object.entries(template.sections).map(([id, section]): [string, object] => {
    const blocks = Object.entries(section.blocks ?? {}).map(([it, block]): [string, object] => [
      it,
      bare(block),
    ]);
    return [
      id,
      {
        ...bare(section),
        ...(section.blocks === undefined ? {} : { blocks: Object.fromEntries<object>(blocks) }),
      },
    ];
  });
  return JSON.stringify({ sections: Object.fromEntries<object>(sections), order: template.order });
}

/** A template's sections as the tree shows them; `null` when unreadable. */
export function structureOf(
  template: string,
  document: unknown,
  text: ThemeText,
): StructureSection[] | null {
  const parsed = readTemplate(document);
  if (parsed === null) return null;
  const { sections, order } = parsed;
  const itemOf = (
    kind: 'sections' | 'blocks',
    instance: {
      readonly type: string;
      readonly name?: string | undefined;
      readonly disabled?: boolean | undefined;
    },
    target: PreviewTarget,
  ): StructureItem => {
    const typeName = typeNameIn(text, kind, instance.type);
    return {
      target,
      type: instance.type,
      name: instance.name ?? typeName,
      typeName: instance.name === undefined ? null : typeName,
      hidden: instance.disabled ?? false,
    };
  };
  return order.flatMap((sectionId) => {
    const section = sections[sectionId];
    if (section === undefined) return [];
    const blocks = (section.blockOrder ?? []).flatMap((blockId): StructureItem[] => {
      const block = section.blocks?.[blockId];
      return block === undefined ? [] : [itemOf('blocks', block, { template, sectionId, blockId })];
    });
    return [{ ...itemOf('sections', section, { template, sectionId, blockId: null }), blocks }];
  });
}

export function sameTarget(a: PreviewTarget | null, b: PreviewTarget | null): boolean {
  return a?.template === b?.template && a?.sectionId === b?.sectionId && a?.blockId === b?.blockId;
}

/** Where an item dropped beside the one at `over` ends up, once it has left `from`. */
export function dropPosition(from: number, over: number, edge: 'before' | 'after'): number {
  const gap = edge === 'after' ? over + 1 : over;
  return gap > from ? gap - 1 : gap;
}
