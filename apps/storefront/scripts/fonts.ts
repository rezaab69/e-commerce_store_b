// Puts the curated fonts' files where the storefront serves them (P3.8.5):
//
//   node scripts/fonts.ts             copies the files src/fonts/faces.json names to public/fonts,
//                                     with each family's license as <font>-LICENSE.txt
//   node scripts/fonts.ts --manifest  writes src/fonts/faces.json from the installed packages first
//
// `dev` and `build` copy before they start. After a font package is added or upgraded, write the
// manifest again: a test fails while it differs from what the packages hold.
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { buildFontFaces, licensePath, sourcePath } from '../src/fonts/build-faces.ts';
import { FONT_FACES, type FontFaces } from '../src/fonts/faces.ts';

const MANIFEST = fileURLToPath(new URL('../src/fonts/faces.json', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../public/fonts/', import.meta.url));

let faces: FontFaces = FONT_FACES;
if (process.argv.includes('--manifest')) {
  faces = buildFontFaces();
  writeFileSync(MANIFEST, `${JSON.stringify(faces, null, 2)}\n`);
  process.stdout.write(`Wrote ${MANIFEST}\n`);
}

mkdirSync(PUBLIC, { recursive: true });
const wanted = new Set<string>();
for (const [id, fontFaces] of Object.entries(faces)) {
  for (const face of fontFaces) {
    wanted.add(face.file);
    copyFileSync(sourcePath(face), `${PUBLIC}${face.file}`);
  }
  // The SIL Open Font License travels with the fonts it covers.
  const license = `${id}-LICENSE.txt`;
  wanted.add(license);
  copyFileSync(licensePath(id), `${PUBLIC}${license}`);
}
// Files of an earlier manifest are removed, so the directory holds what the pages name.
for (const file of readdirSync(PUBLIC)) {
  if (!wanted.has(file)) rmSync(`${PUBLIC}${file}`);
}
process.stdout.write(`Copied ${String(wanted.size)} font and license files to ${PUBLIC}\n`);
