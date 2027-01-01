// Validation of template documents and theme settings against a manifest (storefront §5 rule 5,
// THM-014): the shape, the types allowed where they are, every value, and the limits. Each issue
// carries a JSON Pointer (RFC 6901) to what it is about, so the API can answer with path-level
// errors and the editor can link to them.
import { err, ok, type Result } from '@sb/core';
import type { z } from 'zod';

import { hasSources } from '../sources.ts';
import { checkValue, type ValueContext } from '../values.ts';
import { type StyleContext, styleIssues } from './element-style.ts';
import { DEFAULT_TEMPLATE_LIMITS, type TemplateLimits } from './limits.ts';
import { type SettingsManifest, styleContextOf, type ThemeManifest } from './manifest.ts';
import {
  type TemplateDocument,
  templateDocumentSchema,
  templateTypeOf,
  upgradeTemplate,
} from './template.ts';

export type TemplateIssueCode =
  // The document's shape.
  | 'invalid_shape'
  | 'unknown_key'
  | 'unsupported_schema_version'
  | 'invalid_template_key'
  // Order arrays against their maps.
  | 'missing_from_order'
  | 'unknown_in_order'
  | 'duplicate_in_order'
  // Sections and blocks against the manifest and the limits.
  | 'unknown_section'
  | 'section_not_allowed'
  | 'too_many_sections'
  | 'too_many_of_type'
  | 'unknown_block'
  | 'block_not_allowed'
  | 'too_many_blocks'
  | 'unknown_setting'
  // Values (`checkValue`).
  | 'invalid_type'
  | 'too_long'
  | 'too_small'
  | 'too_big'
  | 'not_on_step'
  | 'not_an_option'
  | 'invalid_format'
  | 'host_not_allowed'
  | 'css_not_allowed'
  | 'source_not_allowed'
  | 'too_many'
  | 'duplicate';

export interface TemplateIssue {
  /** A JSON Pointer into the document, such as `/sections/hero/settings/heading`. */
  readonly path: string;
  readonly code: TemplateIssueCode;
  readonly params?: Readonly<Record<string, string | number>>;
}

export interface ValidateTemplateOptions {
  /** The template's key, such as `product.sale` or `group.header`: where the sections go. */
  readonly key: string;
  readonly limits?: TemplateLimits;
}

/** A JSON Pointer from path segments. */
export function pointer(...segments: readonly (string | number)[]): string {
  return segments
    .map((segment) => `/${String(segment).replaceAll('~', '~0').replaceAll('/', '~1')}`)
    .join('');
}

function shapeIssues(error: z.ZodError): TemplateIssue[] {
  return error.issues.flatMap((issue): TemplateIssue[] => {
    const path = issue.path.map((segment) =>
      typeof segment === 'symbol' ? String(segment) : segment,
    );
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ path: pointer(...path, key), code: 'unknown_key' }));
    }
    if (issue.code === 'invalid_value' && path.length === 1 && path[0] === 'schemaVersion') {
      return [{ path: pointer(...path), code: 'unsupported_schema_version' }];
    }
    return [{ path: pointer(...path), code: 'invalid_shape' }];
  });
}

function orderIssues(
  base: readonly (string | number)[],
  orderKey: string,
  order: readonly string[],
  keys: readonly string[],
): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const seen = new Set<string>();
  for (const [index, key] of order.entries()) {
    if (seen.has(key))
      issues.push({ path: pointer(...base, orderKey, index), code: 'duplicate_in_order' });
    else if (!keys.includes(key))
      issues.push({ path: pointer(...base, orderKey, index), code: 'unknown_in_order' });
    seen.add(key);
  }
  for (const key of keys) {
    if (!seen.has(key))
      issues.push({
        path: pointer(...base, orderKey),
        code: 'missing_from_order',
        params: { key },
      });
  }
  return issues;
}

/** Every problem of stored settings against their schema. */
function settingsIssues(
  base: readonly (string | number)[],
  schema: SettingsManifest,
  settings: Readonly<Record<string, unknown>>,
  context: ValueContext,
): TemplateIssue[] {
  return Object.entries(settings).flatMap(([key, value]): TemplateIssue[] => {
    const descriptor = schema[key];
    if (descriptor === undefined) return [{ path: pointer(...base, key), code: 'unknown_setting' }];
    const problem = checkValue(descriptor, value, context);
    if (problem === null) return [];
    return [
      {
        path: pointer(...base, key, ...(problem.path ?? [])),
        code: problem.code,
        ...(problem.params === undefined ? {} : { params: problem.params }),
      },
    ];
  });
}

/** Every problem of the style an instance stores. */
function instanceStyleIssues(
  base: readonly (string | number)[],
  style: Readonly<Record<string, unknown>> | undefined,
  context: StyleContext,
): TemplateIssue[] {
  if (style === undefined) return [];
  return styleIssues(style, context).map(({ path, problem }) => ({
    path: pointer(...base, 'style', ...path),
    code: problem.code,
    ...(problem.params === undefined ? {} : { params: problem.params }),
  }));
}

/** Whether a section with these `templates` may go in a template type or section group. */
export function placeAllows(templates: readonly string[] | null, place: string): boolean {
  if (templates === null) return !place.startsWith('group.');
  return templates.includes(place);
}

/**
 * Validates a template document against a theme's manifest, after upgrading an older format: its
 * shape; that each section's type
 * exists and may go in this template; each block's type is accepted by its section; every stored
 * setting exists and holds a valid value; order arrays match their maps; and no limit is exceeded.
 * On success, returns the document as parsed.
 */
export function validateTemplate(
  input: unknown,
  manifest: ThemeManifest,
  { key, limits = DEFAULT_TEMPLATE_LIMITS }: ValidateTemplateOptions,
): Result<TemplateDocument, readonly TemplateIssue[]> {
  const place = templateTypeOf(key);
  if (place === null) return err([{ path: '', code: 'invalid_template_key', params: { key } }]);

  const upgraded = upgradeTemplate(input);
  if (!upgraded.ok) return err([{ path: pointer('schemaVersion'), code: upgraded.error }]);
  const parsed = templateDocumentSchema.safeParse(upgraded.value);
  if (!parsed.success) return err(shapeIssues(parsed.error));
  const document = parsed.data;
  const context: ValueContext = {
    colorSchemes: manifest.colorSchemes,
    sources: hasSources(place),
  };
  const styles = styleContextOf(manifest);
  const sectionKeys = Object.keys(document.sections);
  const issues: TemplateIssue[] = orderIssues([], 'order', document.order, sectionKeys);

  if (sectionKeys.length > limits.sectionsPerTemplate) {
    issues.push({
      path: pointer('sections'),
      code: 'too_many_sections',
      params: { maximum: limits.sectionsPerTemplate },
    });
  }

  const perType = new Map<string, number>();
  for (const [id, section] of Object.entries(document.sections)) {
    const base = ['sections', id];
    const definition = manifest.sections[section.type];
    if (definition === undefined) {
      issues.push({
        path: pointer(...base, 'type'),
        code: 'unknown_section',
        params: { type: section.type },
      });
      continue;
    }
    if (!placeAllows(definition.templates, place)) {
      issues.push({
        path: pointer(...base, 'type'),
        code: 'section_not_allowed',
        params: { type: section.type },
      });
    }
    const count = (perType.get(section.type) ?? 0) + 1;
    perType.set(section.type, count);
    if (definition.maxPerTemplate !== null && count === definition.maxPerTemplate + 1) {
      issues.push({
        path: pointer(...base),
        code: 'too_many_of_type',
        params: { type: section.type, maximum: definition.maxPerTemplate },
      });
    }
    issues.push(
      ...settingsIssues(
        [...base, 'settings'],
        definition.settings,
        section.settings ?? {},
        context,
      ),
    );

    issues.push(...instanceStyleIssues(base, section.style, styles));

    const blocks = section.blocks ?? {};
    const blockKeys = Object.keys(blocks);
    issues.push(...orderIssues(base, 'blockOrder', section.blockOrder ?? [], blockKeys));
    const mostBlocks = Math.min(definition.maxBlocks ?? Infinity, limits.blocksPerSection);
    if (blockKeys.length > mostBlocks) {
      issues.push({
        path: pointer(...base, 'blocks'),
        code: 'too_many_blocks',
        params: { maximum: mostBlocks },
      });
    }
    const perBlockType = new Map<string, number>();
    for (const [blockId, block] of Object.entries(blocks)) {
      const blockBase = [...base, 'blocks', blockId];
      const blockDefinition = manifest.blocks[block.type];
      if (blockDefinition === undefined) {
        issues.push({
          path: pointer(...blockBase, 'type'),
          code: 'unknown_block',
          params: { type: block.type },
        });
        continue;
      }
      if (!definition.blocks.includes(block.type)) {
        issues.push({
          path: pointer(...blockBase, 'type'),
          code: 'block_not_allowed',
          params: { type: block.type },
        });
        continue;
      }
      const blockCount = (perBlockType.get(block.type) ?? 0) + 1;
      perBlockType.set(block.type, blockCount);
      if (blockDefinition.limit !== null && blockCount === blockDefinition.limit + 1) {
        issues.push({
          path: pointer(...blockBase),
          code: 'too_many_of_type',
          params: { type: block.type, maximum: blockDefinition.limit },
        });
      }
      issues.push(
        ...settingsIssues(
          [...blockBase, 'settings'],
          blockDefinition.settings,
          block.settings ?? {},
          context,
        ),
        ...instanceStyleIssues(blockBase, block.style, styles),
      );
    }
  }
  return issues.length === 0 ? ok(document) : err(issues);
}

/** Validates a theme instance's global settings against the manifest. */
export function validateThemeSettings(
  input: unknown,
  manifest: ThemeManifest,
): Result<Readonly<Record<string, unknown>>, readonly TemplateIssue[]> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return err([{ path: '', code: 'invalid_shape' }]);
  }
  const settings = input as Readonly<Record<string, unknown>>;
  const issues = settingsIssues([], manifest.settings, settings, {
    colorSchemes: manifest.colorSchemes,
  });
  return issues.length === 0 ? ok(settings) : err(issues);
}
