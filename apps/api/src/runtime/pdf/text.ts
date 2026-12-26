// Text as it is drawn (P6.7.1): broken into lines, each line into runs in the order they are seen,
// by the Unicode Bidirectional Algorithm, and each run into pieces a font has the letters of. Pure:
// the renderer measures and draws the pieces.
import type { TextDirection } from '@sb/i18n';
import bidiFactory from 'bidi-js';

// Verified boundary: its types describe a CommonJS module, and Node loads its ES module.
const bidi = (bidiFactory as unknown as (typeof bidiFactory)['default'])();

export interface Piece<Face> {
  /** As a font lays it out from left to right, or from right to left where its script is. */
  readonly text: string;
  readonly face: Face;
}

/** Whether a font lays `text` out from right to left: it goes by the first letter with a script. */
const STRONG = /[\p{L}\p{M}\u06f0-\u06f9]/u;
const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;

function isLaidOutRightToLeft(text: string): boolean {
  const first = STRONG.exec(text)?.[0];
  return first !== undefined && RIGHT_TO_LEFT.test(first);
}

function reversed(text: string): string {
  return Array.from(text).toReversed().join('');
}

/** The pieces of one line, from left to right on the page. */
export function piecesOf<Face>(
  line: string,
  direction: TextDirection,
  faceOf: (character: string) => Face,
): readonly Piece<Face>[] {
  if (line === '') return [];
  // A line in letters of its own reads its own way, such as an address in another language.
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- one character, without repetition
  const base = /\p{L}/u.test(line) ? undefined : direction;
  const { levels } = bidi.getEmbeddingLevels(line, base);
  const mirrored = bidi.getMirroredCharactersMap(line, levels);
  const runs: { level: number; pieces: Piece<Face>[] }[] = [];
  let index = 0;
  let before = null as { level: number; face: Face } | null;
  for (const character of line) {
    const level = levels[index] ?? 0;
    const face = faceOf(character);
    const shown = mirrored.get(index) ?? character;
    index += character.length;
    const run = runs.at(-1);
    if (run === undefined || before?.level !== level) {
      runs.push({ level, pieces: [{ text: shown, face }] });
    } else if (before.face !== face) {
      run.pieces.push({ text: shown, face });
    } else {
      const last = run.pieces.at(-1);
      run.pieces.splice(-1, 1, { text: `${last?.text ?? ''}${shown}`, face });
    }
    before = { level, face };
  }
  return inVisualOrder(runs).flatMap(({ level, pieces }) => {
    const isRightToLeft = level % 2 === 1;
    const seen = isRightToLeft ? pieces.toReversed() : pieces;
    return seen.map(({ text, face }) => ({
      // A font turns what it lays out from right to left; digits and signs in between it does not.
      text: isLaidOutRightToLeft(text) === isRightToLeft ? text : reversed(text),
      face,
    }));
  });
}

/** Rule L2 of the algorithm: from the highest level down, what is at that level or above turns. */
function inVisualOrder<T extends { readonly level: number }>(runs: readonly T[]): readonly T[] {
  const ordered = [...runs];
  const highest = Math.max(0, ...runs.map(({ level }) => level));
  for (let level = highest; level > 0; level -= 1) {
    let start = 0;
    while (start < ordered.length) {
      let end = start;
      while ((ordered[end]?.level ?? -1) >= level) end += 1;
      if (end > start)
        ordered.splice(start, end - start, ...ordered.slice(start, end).toReversed());
      start = Math.max(end, start + 1);
    }
  }
  return ordered;
}

/**
 * The lines of `text` no wider than `width`: broken at spaces, and within a word that is wider. Words
 * are measured one by one, so that a long text is read once.
 */
export function linesOf(
  text: string,
  width: number,
  measure: (text: string) => number,
): readonly string[] {
  const space = measure(' ');
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = [];
    let line = '';
    let used = 0;
    for (const word of paragraph.split(/\s+/u).filter((part) => part !== '')) {
      const own = measure(word);
      if (line !== '' && used + space + own <= width) {
        line = `${line} ${word}`;
        used += space + own;
        continue;
      }
      if (line !== '') lines.push(line);
      line = word;
      used = own;
      if (own <= width) continue;
      line = '';
      used = 0;
      for (const { segment } of new Intl.Segmenter().segment(word)) {
        const more = measure(segment);
        if (line !== '' && used + more > width) {
          lines.push(line);
          line = '';
          used = 0;
        }
        line += segment;
        used += more;
      }
    }
    return [...lines, line];
  });
}
