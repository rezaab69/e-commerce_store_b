// Documents as PDF files (ORD-006), by PDFKit: A4 pages, the table's head again on each, nothing
// cut off between two. A document read from right to left is the mirror image of the other.
import PDFDocument from 'pdfkit';

import { documentFonts, type FontFace, type FontSet, type FontWeight } from './fonts.ts';
import type { PdfRenderer, PrintedBlock, PrintedCell, PrintedDocument } from './pdf.ts';
import { linesOf, piecesOf } from './text.ts';

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 48;
const WIDTH = PAGE.width - 2 * MARGIN;
/** The page's number is under it. */
const BOTTOM = PAGE.height - MARGIN - 20;
const GAP = 12;
const LINE_HEIGHT = 1.45;

const INK = '#1a1a1a';
const MUTED = '#5c5c5c';
const RULE = '#d0d0d0';
const WARNING = '#a32020';

interface Style {
  readonly size: number;
  readonly weight?: FontWeight;
  readonly color?: string;
}

const BODY: Style = { size: 9.5 };
const SMALL: Style = { size: 8, color: MUTED };
const LABEL: Style = { size: 8, weight: 'bold', color: MUTED };

interface Place {
  /** From the side the document is read from. */
  readonly start: number;
  readonly width: number;
  readonly align?: 'start' | 'end';
}

/** One document being made: where the next thing goes, and what was drawn. */
class Sheet {
  readonly #pdf: PDFKit.PDFDocument;
  readonly #fonts: FontSet;
  readonly #isMirrored: boolean;
  /** The file holds only the fonts it is written in. */
  readonly #known = new Set<string>();
  readonly #widths = new Map<string, number>();
  y = MARGIN;

  constructor(pdf: PDFKit.PDFDocument, fonts: FontSet, isMirrored: boolean) {
    this.#pdf = pdf;
    this.#fonts = fonts;
    this.#isMirrored = isMirrored;
  }

  #piecesOf(line: string, { weight = 'regular' }: Style) {
    return piecesOf(line, this.#isMirrored ? 'rtl' : 'ltr', (character) =>
      this.#fonts.faceOf(character, weight),
    );
  }

  #choose({ data, name }: FontFace): PDFKit.PDFDocument {
    if (!this.#known.has(name)) {
      this.#pdf.registerFont(name, data);
      this.#known.add(name);
    }
    return this.#pdf.font(name);
  }

  #widthOf(line: string, style: Style): number {
    return this.#piecesOf(line, style).reduce((sum, { text, face }) => {
      this.#choose(face).fontSize(style.size);
      return sum + this.#pdf.widthOfString(text, { features: [] });
    }, 0);
  }

  linesOf(text: string, width: number, style: Style): readonly string[] {
    return linesOf(text, width, (word) => {
      const key = `${style.weight ?? 'regular'} ${String(style.size)} ${word}`;
      const known = this.#widths.get(key);
      if (known !== undefined) return known;
      const measured = this.#widthOf(word, style);
      this.#widths.set(key, measured);
      return measured;
    });
  }

  heightOf(text: string, width: number, style: Style): number {
    return this.linesOf(text, width, style).length * style.size * LINE_HEIGHT;
  }

  /** Draws `text` at `top`, and answers how high it is. */
  write(text: string, { start, width, align = 'start' }: Place, top: number, style: Style): number {
    const lines = this.linesOf(text, width, style);
    for (const [index, line] of lines.entries()) {
      const pieces = this.#piecesOf(line, style);
      const left = this.#isMirrored ? MARGIN + WIDTH - start - width : MARGIN + start;
      const isOnTheRight = (align === 'end') !== this.#isMirrored;
      let x = isOnTheRight ? left + width - this.#widthOf(line, style) : left;
      const y = top + index * style.size * LINE_HEIGHT;
      for (const { text: piece, face } of pieces) {
        this.#choose(face)
          .fontSize(style.size)
          .fillColor(style.color ?? INK)
          // All from one line, however high the letters of its fonts are.
          .text(piece, x, y + style.size, {
            lineBreak: false,
            features: [],
            baseline: 'alphabetic',
          });
        x += this.#pdf.widthOfString(piece, { features: [] });
      }
    }
    return lines.length * style.size * LINE_HEIGHT;
  }

  /** Goes on further down the page. */
  down(height: number): void {
    this.y += height;
  }

  rule(): void {
    this.#pdf
      .moveTo(MARGIN, this.y)
      .lineTo(MARGIN + WIDTH, this.y)
      .lineWidth(0.5)
      .strokeColor(RULE)
      .stroke();
  }

  /** A new page when `height` does not fit on this one any more. */
  fit(height: number, onNewPage?: () => void): void {
    if (this.y + height <= BOTTOM || this.y === MARGIN) return;
    this.#pdf.addPage();
    this.y = MARGIN;
    onNewPage?.();
  }

  numberPages(label: PrintedDocument['pageLabel']): void {
    const { count } = this.#pdf.bufferedPageRange();
    for (let page = 0; page < count; page += 1) {
      this.#pdf.switchToPage(page);
      const place: Place = { start: 0, width: WIDTH, align: 'end' };
      this.write(label(page + 1, count), place, PAGE.height - MARGIN, SMALL);
    }
  }
}

function heading(sheet: Sheet, { title, issuer, warning, facts }: PrintedDocument): void {
  const half = (WIDTH - GAP) / 2;
  const left = sheet.write(issuer, { start: 0, width: half }, sheet.y, {
    size: 13,
    weight: 'bold',
  });
  const place: Place = { start: half + GAP, width: half, align: 'end' };
  const right = sheet.write(title, place, sheet.y, { size: 18, weight: 'bold' });
  sheet.down(Math.max(left, right) + GAP);
  if (warning !== null) {
    const style: Style = { size: 10, weight: 'bold', color: WARNING };
    sheet.down(sheet.write(warning, { start: 0, width: WIDTH }, sheet.y, style) + GAP);
  }
  const width = (WIDTH - GAP * (facts.length - 1)) / Math.max(1, facts.length);
  const heights = facts.map(({ label, value }, index) => {
    const at = { start: index * (width + GAP), width };
    const above = sheet.write(label, at, sheet.y, LABEL);
    return above + sheet.write(value, at, sheet.y + above, BODY);
  });
  sheet.down(Math.max(0, ...heights) + GAP);
}

function beside(sheet: Sheet, blocks: readonly PrintedBlock[]): void {
  if (blocks.length === 0) return;
  sheet.rule();
  sheet.down(GAP);
  const width = (WIDTH - GAP * (blocks.length - 1)) / blocks.length;
  const heights = blocks.map(({ title, lines }, index) => {
    const at = { start: index * (width + GAP), width };
    let height = sheet.write(title, at, sheet.y, LABEL);
    for (const line of lines) height += sheet.write(line, at, sheet.y + height, BODY);
    return height;
  });
  sheet.down(Math.max(...heights) + GAP);
}

function table(sheet: Sheet, { columns, rows }: PrintedDocument['table']): void {
  const shares = columns.reduce((sum, { share }) => sum + share, 0);
  const free = WIDTH - GAP * (columns.length - 1);
  let start = 0;
  const places = columns.map(({ align, share }): Place => {
    const place = { start, width: (free * share) / shares, align };
    start += place.width + GAP;
    return place;
  });
  const head = () => {
    sheet.rule();
    sheet.down(6);
    const heights = columns.map(({ label }, index) =>
      sheet.write(label, places[index] ?? { start: 0, width: WIDTH }, sheet.y, LABEL),
    );
    sheet.down(Math.max(...heights) + 4);
    sheet.rule();
    sheet.down(6);
  };
  const heightOf = ({ text, details = [] }: PrintedCell, width: number) =>
    details.reduce(
      (sum, detail) => sum + sheet.heightOf(detail, width, SMALL),
      sheet.heightOf(text, width, BODY),
    );
  sheet.fit(80);
  head();
  for (const row of rows) {
    const height = Math.max(
      ...row.map((cell, index) => heightOf(cell, places[index]?.width ?? WIDTH)),
    );
    sheet.fit(height, head);
    for (const [index, { text, details = [] }] of row.entries()) {
      const place = places[index] ?? { start: 0, width: WIDTH };
      let written = sheet.write(text, place, sheet.y, BODY);
      for (const detail of details) written += sheet.write(detail, place, sheet.y + written, SMALL);
    }
    sheet.down(height + 6);
  }
  sheet.rule();
  sheet.down(GAP);
}

function totals(sheet: Sheet, rows: PrintedDocument['totals']): void {
  const start = WIDTH * 0.5;
  const width = (WIDTH - start - GAP) / 2;
  for (const { label, amount, strong = false } of rows) {
    const style: Style = strong ? { size: 11, weight: 'bold' } : BODY;
    const height = Math.max(
      sheet.heightOf(label, width, style),
      sheet.heightOf(amount, width, style),
    );
    sheet.fit(height);
    sheet.write(label, { start, width }, sheet.y, style);
    const place: Place = { start: start + width + GAP, width, align: 'end' };
    sheet.write(amount, place, sheet.y, style);
    sheet.down(height + 3);
  }
  sheet.down(GAP);
}

function paragraph(sheet: Sheet, text: string, style: Style): void {
  // Line by line: a long text goes on over the page's end.
  for (const line of sheet.linesOf(text, WIDTH, style)) {
    sheet.fit(style.size * LINE_HEIGHT);
    sheet.down(sheet.write(line, { start: 0, width: WIDTH }, sheet.y, style));
  }
}

export const pdfkitRenderer: PdfRenderer = Object.freeze({
  render: async (document: PrintedDocument): Promise<Uint8Array> => {
    const { createdAt, direction, footer, issuer, locale, notes, pageLabel, parties, title } =
      document;
    const fonts = await documentFonts();
    const pdf = new PDFDocument({
      size: 'A4',
      margin: 0,
      lang: locale,
      bufferPages: true,
      // Without it, the default font is read, which nothing here is written in.
      font: null as unknown as string,
      info: { Title: title, Author: issuer, CreationDate: createdAt },
    });
    const chunks: Uint8Array[] = [];
    const ended = new Promise<void>((resolve, reject) => {
      pdf.on('data', (chunk: Uint8Array) => chunks.push(chunk));
      pdf.on('end', resolve);
      pdf.on('error', reject);
    });
    const sheet = new Sheet(pdf, fonts, direction === 'rtl');
    heading(sheet, document);
    beside(sheet, parties);
    table(sheet, document.table);
    totals(sheet, document.totals);
    for (const { title: about, lines } of notes) {
      sheet.fit(40);
      paragraph(sheet, about, LABEL);
      for (const line of lines) paragraph(sheet, line, BODY);
      sheet.down(GAP);
    }
    if (footer !== '') {
      sheet.fit(30);
      sheet.rule();
      sheet.down(8);
      paragraph(sheet, footer, SMALL);
    }
    sheet.numberPages(pageLabel);
    pdf.end();
    await ended;
    return Buffer.concat(chunks);
  },
});
