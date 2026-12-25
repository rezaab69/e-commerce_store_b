// What the themes module does to settings and template documents besides validating them, which
// the theme SDK does against the theme's manifest (storefront §5; THM-014): rich text is sanitized
// before it is stored, and the SDK's issues become the Admin API's field issues.
import type { FieldIssue } from '@sb/core';
import type {
  SettingsManifest,
  TemplateDocument,
  TemplateIssue,
  ThemeManifest,
} from '@sb/theme-sdk/document';

type Settings = Readonly<Record<string, unknown>>;

/** Makes untrusted HTML safe to render: the platform's rich-text sanitizer (security §6.4). */
export type Sanitize = (html: string) => string;

/**
 * The settings with every `richtext` value sanitized, so that a theme's `RichText` may render them
 * (storefront §4). Values of other kinds, and keys the schema does not know, are kept as they are:
 * validation has refused them already.
 */
export function sanitizeSettings(
  schema: SettingsManifest,
  settings: Settings,
  sanitize: Sanitize,
): Settings {
  return Object.fromEntries(
    Object.entries(settings).map(([key, value]) => [
      key,
      schema[key]?.kind === 'richtext' && typeof value === 'string' ? sanitize(value) : value,
    ]),
  );
}

/** The document with the `richtext` settings of its sections and blocks sanitized. */
export function sanitizeTemplate(
  document: TemplateDocument,
  manifest: ThemeManifest,
  sanitize: Sanitize,
): TemplateDocument {
  const sections = Object.fromEntries(
    Object.entries(document.sections).map(([key, section]) => {
      const definition = manifest.sections[section.type];
      if (definition === undefined) return [key, section];
      const blocks =
        section.blocks === undefined
          ? undefined
          : Object.fromEntries(
              Object.entries(section.blocks).map(([blockKey, block]) => {
                const schema = manifest.blocks[block.type]?.settings;
                return [
                  blockKey,
                  schema === undefined || block.settings === undefined
                    ? block
                    : { ...block, settings: sanitizeSettings(schema, block.settings, sanitize) },
                ];
              }),
            );
      return [
        key,
        {
          ...section,
          ...(section.settings === undefined
            ? {}
            : { settings: sanitizeSettings(definition.settings, section.settings, sanitize) }),
          ...(blocks === undefined ? {} : { blocks }),
        },
      ];
    }),
  );
  return { ...document, sections };
}

/**
 * The Admin API's path of a JSON Pointer into the value at `field` (API design §7):
 * `/sections/hero/settings/height` within `document` is `document.sections.hero.settings.height`,
 * and `/order/2` is `document.order[2]`.
 */
export function fieldPathOf(field: string, pointer: string): string {
  if (pointer === '') return field;
  return pointer
    .slice(1)
    .split('/')
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce(
      (path, segment) =>
        /^(0|[1-9]\d*)$/.test(segment) ? `${path}[${segment}]` : `${path}.${segment}`,
      field,
    );
}

const MESSAGES: Readonly<Record<TemplateIssue['code'], string>> = {
  invalid_shape: 'Must be a template document: schemaVersion, sections and order.',
  unknown_key: 'Is not part of a template document.',
  unsupported_schema_version: 'Is a template format this version of the platform cannot read.',
  invalid_template_key: 'Is not a template key.',
  missing_from_order: 'Is missing from the order.',
  unknown_in_order: 'Names nothing in the document.',
  duplicate_in_order: 'Is in the order twice.',
  unknown_section: 'Is not a section of this theme.',
  section_not_allowed: 'This section cannot be added to this template.',
  too_many_sections: 'The template has more sections than allowed.',
  too_many_of_type: 'The template has more sections of this type than allowed.',
  unknown_block: 'Is not a block of this theme.',
  block_not_allowed: 'This section does not accept this block.',
  too_many_blocks: 'The section has more blocks than allowed.',
  unknown_setting: 'Is not a setting of this schema.',
  invalid_type: 'Has the wrong type.',
  too_long: 'Is too long.',
  too_small: 'Is too small.',
  too_big: 'Is too big.',
  not_on_step: 'Is not a multiple of the step.',
  not_an_option: 'Is not one of the options.',
  invalid_format: 'Has an invalid format.',
  css_not_allowed: 'Holds something that custom CSS may not.',
  source_not_allowed: 'Cannot show custom data here.',
  host_not_allowed: 'Comes from a host that is not allowed.',
  too_many: 'Has too many items.',
  duplicate: 'Is listed twice.',
};

/** The SDK's issues as field issues of the request body's `field`. */
export function fieldIssuesOf(field: string, issues: readonly TemplateIssue[]): FieldIssue[] {
  return issues.map((issue) => {
    const params = Object.entries(issue.params ?? {})
      .map(([name, value]) => `${name} ${String(value)}`)
      .join(', ');
    return {
      path: fieldPathOf(field, issue.path),
      code: issue.code,
      message: params === '' ? MESSAGES[issue.code] : `${MESSAGES[issue.code]} (${params})`,
    };
  });
}
