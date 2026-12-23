// What an email takes from the store's published theme (NTF-001): the color of its buttons and its
// logo. They are the settings the storefront's own first-party pages use (storefront §10): the
// global `colorAccent` and `colorAccentText`, and the `logo` of a section of the header.
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { type TemplateDocument, templateDocumentSchema } from '@sb/theme-sdk/document';

import type { ShownThemes } from './shown-themes.ts';

export interface ThemeLook {
  /** As `#rrggbb`; `null` when the theme has no such setting. */
  readonly accent: string | null;
  readonly accentText: string | null;
  readonly logoId: Uuid | null;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

const colorOf = (value: unknown): string | null =>
  typeof value === 'string' && HEX_COLOR.test(value) ? value : null;

/** The logo of the first shown section that has one. */
function logoOf({ order, sections }: TemplateDocument): Uuid | null {
  for (const key of order) {
    const section = sections[key];
    const logo = section?.disabled === true ? undefined : section?.settings?.logo;
    if (typeof logo !== 'string') continue;
    const id = decodeTypeId(ID_PREFIXES.media, logo);
    if (id.ok) return id.value;
  }
  return null;
}

/** In the open unit of work of the store. */
export async function themeLook(
  themes: Pick<ShownThemes, 'published' | 'template'>,
): Promise<ThemeLook> {
  const theme = await themes.published();
  if (theme === null) return { accent: null, accentText: null, logoId: null };
  const setting = (key: string): unknown => {
    const descriptor = theme.manifest.settings[key];
    return (
      theme.settings[key] ??
      (descriptor !== undefined && 'default' in descriptor ? descriptor.default : undefined)
    );
  };
  const header = templateDocumentSchema.safeParse(
    (await themes.template(theme, 'group.header'))?.document,
  );
  return {
    accent: colorOf(setting('colorAccent')),
    accentText: colorOf(setting('colorAccentText')),
    logoId: header.success ? logoOf(header.data) : null,
  };
}
