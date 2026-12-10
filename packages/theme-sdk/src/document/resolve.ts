// From a stored document to what components receive (storefront §5 rules 1, 3 and 4): defaults
// applied to every setting the document does not store, images and links resolved through
// references the runtime looked up, and hidden or unknown sections and blocks left out.
import type { StorefrontImage } from '../data/types.ts';
import type { ImageValue, LinkValue, ResolvedLink } from '../settings.ts';
import { checkValue, type ValueContext } from '../values.ts';
import type { SettingsManifest, ThemeManifest } from './manifest.ts';
import type { TemplateDocument } from './template.ts';

/** What the runtime looked up for a document's images and resource links. */
export interface References {
  /** Library images by media identifier. */
  readonly images: ReadonlyMap<string, StorefrontImage>;
  /** Addresses of linked resources by `linkKey`. */
  readonly links: ReadonlyMap<string, string>;
}

export const NO_REFERENCES: References = Object.freeze({ images: new Map(), links: new Map() });

/** The key of a resource link in `References.links`, such as `product:prod_…`. */
export function linkKey(link: Extract<LinkValue, { readonly id: string }>): string {
  return `${link.type}:${link.id}`;
}

const FIXED_ADDRESSES: Readonly<Record<string, string>> = {
  home: '/',
  search: '/search',
  collections: '/collections',
};

function resolveLink(value: LinkValue, references: References): ResolvedLink | null {
  if (value.type === 'url') return { href: value.url };
  if ('id' in value) {
    const href = references.links.get(linkKey(value));
    return href === undefined ? null : { href };
  }
  return { href: FIXED_ADDRESSES[value.type] ?? '/' };
}

function resolveImage(value: ImageValue, references: References): StorefrontImage | null {
  const image = references.images.get(value.mediaId);
  if (image === undefined) return null;
  return {
    ...image,
    ...(value.alt === undefined ? {} : { alt: value.alt }),
    ...(value.focalPoint === undefined ? {} : { focalPoint: value.focalPoint }),
  };
}

/**
 * The values a component receives: each stored value that is still valid, otherwise the default,
 * otherwise `null`. A value that became invalid (after a theme update, say) falls back rather than
 * failing the page; the validator reports it when the document is next saved.
 */
export function resolveSettings(
  schema: SettingsManifest,
  stored: Readonly<Record<string, unknown>> | undefined,
  references: References,
  context: ValueContext,
): Readonly<Record<string, unknown>> {
  const resolved: Record<string, unknown> = {};
  for (const [key, descriptor] of Object.entries(schema)) {
    const candidate = stored?.[key];
    const value =
      candidate !== undefined && checkValue(descriptor, candidate, context) === null
        ? candidate
        : 'default' in descriptor
          ? descriptor.default
          : undefined;
    if (descriptor.kind === 'image') {
      resolved[key] = value === undefined ? null : resolveImage(value as ImageValue, references);
    } else if (descriptor.kind === 'link') {
      resolved[key] = value === undefined ? null : resolveLink(value as LinkValue, references);
    } else if (descriptor.kind === 'product_list' || descriptor.kind === 'collection_list') {
      resolved[key] = value ?? [];
    } else {
      resolved[key] = value ?? null;
    }
  }
  return Object.freeze(resolved);
}

export interface ResolvedBlock {
  readonly id: string;
  readonly type: string;
  readonly settings: Readonly<Record<string, unknown>>;
}

export interface ResolvedSection {
  readonly id: string;
  readonly type: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly blocks: readonly ResolvedBlock[];
}

/** A section or block left out at render, and why: the editor flags it (storefront §5 rule 4). */
export interface SkippedInstance {
  readonly id: string;
  readonly type: string;
  readonly reason: 'unknown_type' | 'not_accepted';
}

export interface ResolvedTemplate {
  readonly sections: readonly ResolvedSection[];
  readonly skipped: readonly SkippedInstance[];
}

/**
 * The sections of a document in order, each with its visible blocks in order, ready to render.
 * Hidden sections and blocks are left out silently; unknown types, and blocks their section no
 * longer accepts, are left out and reported. Keys in an order array without an instance are
 * ignored, and instances missing from it are not rendered.
 */
export function resolveTemplate(
  document: TemplateDocument,
  manifest: ThemeManifest,
  references: References = NO_REFERENCES,
): ResolvedTemplate {
  const context: ValueContext = { colorSchemes: manifest.colorSchemes };
  const sections: ResolvedSection[] = [];
  const skipped: SkippedInstance[] = [];
  for (const id of new Set(document.order)) {
    const section = document.sections[id];
    if (section === undefined || section.disabled === true) continue;
    const definition = manifest.sections[section.type];
    if (definition === undefined) {
      skipped.push({ id, type: section.type, reason: 'unknown_type' });
      continue;
    }
    const blocks: ResolvedBlock[] = [];
    for (const blockId of new Set(section.blockOrder ?? [])) {
      const block = section.blocks?.[blockId];
      if (block === undefined || block.disabled === true) continue;
      const blockDefinition = manifest.blocks[block.type];
      if (blockDefinition === undefined || !definition.blocks.includes(block.type)) {
        skipped.push({
          id: blockId,
          type: block.type,
          reason: blockDefinition === undefined ? 'unknown_type' : 'not_accepted',
        });
        continue;
      }
      blocks.push({
        id: blockId,
        type: block.type,
        settings: resolveSettings(blockDefinition.settings, block.settings, references, context),
      });
    }
    sections.push({
      id,
      type: section.type,
      settings: resolveSettings(definition.settings, section.settings, references, context),
      blocks,
    });
  }
  return { sections, skipped };
}

/** What a document references that the runtime must look up before resolving it. */
export interface ReferenceRequest {
  readonly mediaIds: readonly string[];
  readonly links: readonly Extract<LinkValue, { readonly id: string }>[];
}

function collect(
  schema: SettingsManifest,
  stored: Readonly<Record<string, unknown>> | undefined,
  context: ValueContext,
  mediaIds: Set<string>,
  links: Map<string, Extract<LinkValue, { readonly id: string }>>,
): void {
  for (const [key, descriptor] of Object.entries(schema)) {
    const value = stored?.[key];
    if (value === undefined || checkValue(descriptor, value, context) !== null) continue;
    if (descriptor.kind === 'image') mediaIds.add((value as ImageValue).mediaId);
    if (descriptor.kind === 'link') {
      const link = value as LinkValue;
      if ('id' in link) links.set(linkKey(link), link);
    }
  }
}

/**
 * The images and resource links of the valid settings of a page's templates (the template and its
 * section groups) and of the theme's global settings, each once.
 */
export function referencesOf(
  manifest: ThemeManifest,
  {
    templates = [],
    settings,
  }: {
    readonly templates?: readonly TemplateDocument[];
    readonly settings?: Readonly<Record<string, unknown>>;
  },
): ReferenceRequest {
  const context: ValueContext = { colorSchemes: manifest.colorSchemes };
  const mediaIds = new Set<string>();
  const links = new Map<string, Extract<LinkValue, { readonly id: string }>>();
  collect(manifest.settings, settings, context, mediaIds, links);
  for (const section of templates.flatMap((document) => Object.values(document.sections))) {
    const definition = manifest.sections[section.type];
    if (definition === undefined) continue;
    collect(definition.settings, section.settings, context, mediaIds, links);
    for (const block of Object.values(section.blocks ?? {})) {
      const blockDefinition = manifest.blocks[block.type];
      if (blockDefinition !== undefined) {
        collect(blockDefinition.settings, block.settings, context, mediaIds, links);
      }
    }
  }
  return { mediaIds: [...mediaIds], links: [...links.values()] };
}

/** The theme's global settings with defaults applied and references resolved. */
export function resolveThemeSettings(
  stored: Readonly<Record<string, unknown>> | undefined,
  manifest: ThemeManifest,
  references: References = NO_REFERENCES,
): Readonly<Record<string, unknown>> {
  return resolveSettings(manifest.settings, stored, references, {
    colorSchemes: manifest.colorSchemes,
  });
}
