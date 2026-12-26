// The letters of printed documents (P6.7.1): self-hosted fonts of the curated catalog, as static
// WOFF files, each with the letters of some scripts. A character is drawn in the first that has it;
// one that none has, such as a Chinese one, as the mark a font has for what it does not know.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { create, type Font } from 'fontkit';

export type FontWeight = 'regular' | 'bold';

export interface FontFace {
  readonly name: string;
  readonly data: Buffer;
}

export interface FontSet {
  faceOf(character: string, weight: FontWeight): FontFace;
}

const FILES = [
  ['inter', 'latin'],
  ['inter', 'latin-ext'],
  ['vazirmatn', 'arabic'],
  ['inter', 'cyrillic'],
  ['inter', 'cyrillic-ext'],
  ['inter', 'greek'],
  ['inter', 'vietnamese'],
  ['frank-ruhl-libre', 'hebrew'],
] as const;

const WEIGHTS: Readonly<Record<FontWeight, number>> = { regular: 400, bold: 700 };

interface LoadedFace extends FontFace {
  readonly has: (codePoint: number) => boolean;
}

async function load(family: string, subset: string, weight: number): Promise<LoadedFace> {
  const name = `${family}-${subset}-${String(weight)}`;
  const { resolve } = createRequire(import.meta.url);
  const data = await readFile(resolve(`@fontsource/${family}/files/${name}-normal.woff`));
  // Verified boundary: a WOFF file holds one font, not a collection.
  const font = create(data) as Font;
  return { name, data, has: (codePoint) => font.hasGlyphForCodePoint(codePoint) };
}

async function loadAll(): Promise<FontSet> {
  const faces = new Map<FontWeight, readonly LoadedFace[]>();
  for (const weight of ['regular', 'bold'] as const) {
    faces.set(
      weight,
      await Promise.all(FILES.map(([family, subset]) => load(family, subset, WEIGHTS[weight]))),
    );
  }
  return {
    faceOf: (character, weight) => {
      const known = faces.get(weight) ?? [];
      const codePoint = character.codePointAt(0) ?? 0;
      const face = known.find(({ has }) => has(codePoint)) ?? known[0];
      if (face === undefined) throw new Error('There is no font to print with');
      return face;
    },
  };
}

let fonts: Promise<FontSet> | undefined;

/** Read once, when the first document is made. */
export function documentFonts(): Promise<FontSet> {
  fonts ??= loadAll().catch((error: unknown) => {
    fonts = undefined;
    throw error;
  });
  return fonts;
}
