// The faces of the curated fonts (P3.8.5), read from the Fontsource packages the storefront depends
// on: each font's variable weight axis, upright and italic where the family has one, split by
// script into subsets with their Unicode ranges. A face's file is named after its content, so a
// new version of a package gets new addresses and the old ones can be kept forever. Node only:
// `scripts/fonts.ts` writes the manifest the pages read and copies the files they name.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { FONT_CATALOG } from '@sb/contracts';

import type { FontFace, FontFaces } from './faces.ts';

const require = createRequire(import.meta.url);

/** The weight axis's stylesheets of a Fontsource variable package, by the style they hold. */
const STYLESHEETS = [
  { file: 'wght.css', style: 'normal' },
  { file: 'wght-italic.css', style: 'italic' },
] as const;

const FACE = /\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*\{([^}]*)\}/g;

function property(block: string, name: string): string {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(block);
  if (match?.[1] === undefined) throw new Error(`A face has no ${name}`);
  return match[1].trim();
}

function packageDirectory(id: string): string {
  return dirname(require.resolve(`@fontsource-variable/${id}/package.json`));
}

/** Every face of a font, upright first, each subset in the package's order. */
function facesOf(id: string): FontFace[] {
  const directory = packageDirectory(id);
  return STYLESHEETS.flatMap(({ file, style }) => {
    const path = join(directory, file);
    if (!existsSync(path)) return [];
    const css = readFileSync(path, 'utf8');
    return [...css.matchAll(FACE)].map(([, name = '', block = '']) => {
      const url = /url\(\.\/files\/([\w.-]+\.woff2)\)/.exec(property(block, 'src'))?.[1];
      if (url === undefined) throw new Error(`Face ${name} of ${id} has no WOFF2 file`);
      const subset = name.replace(`${id}-`, '').replace(/-wght-(?:normal|italic)$/, '');
      const bytes = readFileSync(join(directory, 'files', url));
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
      return {
        subset,
        style,
        weight: property(block, 'font-weight'),
        unicodeRange: property(block, 'unicode-range'),
        file: url.replace(/\.woff2$/, `.${hash}.woff2`),
        source: `@fontsource-variable/${id}/files/${url}`,
      };
    });
  });
}

/** The manifest of every downloadable font of the catalog. */
export function buildFontFaces(): FontFaces {
  const faces: Record<string, readonly FontFace[]> = {};
  for (const font of FONT_CATALOG) {
    if (!font.system) faces[font.id] = facesOf(font.id);
  }
  return faces;
}

/** Where a face's file is on this machine. */
export function sourcePath(face: FontFace): string {
  return require.resolve(face.source);
}

/** Where a font's license is on this machine: the OFL text of its package. */
export function licensePath(id: string): string {
  return require.resolve(`@fontsource-variable/${id}/LICENSE`);
}
