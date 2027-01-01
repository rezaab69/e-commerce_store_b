// The own styles of a page's sections and blocks (ADR-031; storefront §5.1): the rules in the frame
// of the section they are for, so that they arrive with it, and what they share, fonts and pictures,
// once for the page.
import type { FontId, FontScript } from '@sb/contracts';
import type { ResolvedSection, ResolvedStyle, ResolvedTemplate } from '@sb/theme-sdk/document';
import { styleFonts, stylesMarkedParts } from '@sb/theme-sdk/document';
import { elementCss, elementSelector, styleDefinitions, styleKey } from '@sb/theme-sdk/runtime';
import type { JSX } from 'react';

import { fontsInUse, fontStack } from '../fonts/faces.ts';

interface StyledPart {
  readonly blockId: string | undefined;
  readonly style: ResolvedStyle;
}

/** The section itself and those of its blocks that have a style. */
function styledParts(section: ResolvedSection): StyledPart[] {
  return [
    { blockId: undefined, style: section.style },
    ...section.blocks.map(({ id, style }) => ({ blockId: id, style })),
  ].flatMap(({ blockId, style }) => (style === undefined ? [] : [{ blockId, style }]));
}

export function isStyled(section: ResolvedSection): boolean {
  return styledParts(section).length > 0;
}

/**
 * The rules of a section and its blocks. An element for each, marked with the block, so that the
 * editor can put a newer style in its place. Ordinary elements rather than React's stylesheets,
 * for the reason in `custom-styles.tsx`.
 */
export function ElementStyles({
  section,
  templateKey,
}: {
  readonly section: ResolvedSection;
  readonly templateKey: string;
}): JSX.Element {
  const key = styleKey(templateKey, section.id);
  return (
    <>
      {styledParts(section).map(({ blockId, style }) => (
        <style key={blockId ?? ''} data-sb-css={blockId ?? ''}>
          {elementCss({ key, blockId }, style.rules)}
        </style>
      ))}
    </>
  );
}

export interface PageStyles {
  /** The fonts to load for them, beyond those the theme's settings load. */
  readonly fonts: readonly FontId[];
  /** The custom properties that the rules read. */
  readonly definitions: string;
  /** Whether a rule names a setting the theme marks, which only a draft marks otherwise. */
  readonly marksSettings: boolean;
  /** The selectors of what enters the page with an animation. */
  readonly entering: readonly string[];
}

/** What the styles of a page's templates need of the page. */
export function pageStyles(
  templates: readonly (readonly [key: string, template: ResolvedTemplate | null])[],
  script: FontScript,
  loaded: readonly FontId[],
): PageStyles {
  const parts = templates.flatMap(([templateKey, template]) =>
    (template?.sections ?? []).flatMap((section) =>
      styledParts(section).map((part) => ({ ...part, key: styleKey(templateKey, section.id) })),
    ),
  );
  const named = [...new Set(parts.flatMap(({ style }) => styleFonts(style.rules)))];
  const stacks = new Map(
    named.flatMap((id) => {
      const stack = fontStack(id, script);
      return stack === null ? [] : [[id, stack] as const];
    }),
  );
  const images = new Map(
    parts.flatMap(({ style }) => style.images.map((image) => [image.id, image] as const)),
  );
  return {
    fonts: fontsInUse(named, script).filter((font) => !loaded.includes(font)),
    definitions: styleDefinitions(stacks, images.values()),
    marksSettings: parts.some(({ style }) => stylesMarkedParts(style.rules)),
    entering: parts.flatMap(({ key, blockId, style }) =>
      style.rules.animation === undefined ? [] : [elementSelector({ key, blockId })],
    ),
  };
}

export function StyleDefinitions({ css }: { readonly css: string }): JSX.Element | null {
  return css === '' ? null : <style data-sb-style-definitions="">{css}</style>;
}
