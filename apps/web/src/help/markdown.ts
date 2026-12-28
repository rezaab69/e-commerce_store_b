// The little Markdown that the help center's articles and the developers' guides are written in: a
// title, headings, paragraphs, lists, blocks of code, `code`, **bold** and links. It becomes data, which React renders, so an article cannot bring HTML.
export type Inline =
  | { readonly kind: 'text' | 'strong' | 'code'; readonly text: string }
  | { readonly kind: 'link'; readonly text: string; readonly href: string };

export type Block =
  | { readonly kind: 'heading'; readonly text: string }
  | { readonly kind: 'code'; readonly language: string; readonly text: string }
  | { readonly kind: 'paragraph'; readonly content: readonly Inline[] }
  | {
      readonly kind: 'list';
      readonly ordered: boolean;
      readonly items: readonly (readonly Inline[])[];
    };

export interface Article {
  readonly title: string;
  readonly summary: string;
  readonly blocks: readonly Block[];
}

const INLINE = /\*\*(?<strong>.+?)\*\*|`(?<code>[^`]+)`|\[(?<label>[^\]]+)\]\((?<href>[^)\s]+)\)/gu;
const ITEM = /^(?:- |(?<number>\d+)\. )/;

export function parseInline(source: string): readonly Inline[] {
  const parts: Inline[] = [];
  let end = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > end) parts.push({ kind: 'text', text: source.slice(end, match.index) });
    const { strong, code, label, href } = match.groups ?? {};
    if (strong !== undefined) parts.push({ kind: 'strong', text: strong });
    else if (code !== undefined) parts.push({ kind: 'code', text: code });
    else parts.push({ kind: 'link', text: label ?? '', href: href ?? '' });
    end = match.index + match[0].length;
  }
  if (end < source.length) parts.push({ kind: 'text', text: source.slice(end) });
  return parts;
}

const FENCED = /^```(?<language>\w*)\n(?<text>[\s\S]*)\n```$/;

/** The blocks of a text, apart by empty lines; those within a block of code belong to it. */
const partsOf = (source: string): readonly string[] =>
  (source.trim().match(/^```[\s\S]*?^```$|(?:(?!```).+(?:\n|$))+/gm) ?? []).map((part) =>
    part.trim(),
  );

/** @throws {Error} when the text has no title or no summary. */
export function parseArticle(source: string): Article {
  const [heading = '', summary = '', ...rest] = partsOf(source);
  if (!heading.startsWith('# ') || summary === '') {
    throw new Error('An article begins with its title and one paragraph that sums it up.');
  }
  return {
    title: heading.slice(2).trim(),
    summary,
    blocks: rest.map((block): Block => {
      const code = FENCED.exec(block)?.groups;
      if (code !== undefined) {
        return { kind: 'code', language: code.language ?? '', text: code.text ?? '' };
      }
      if (block.startsWith('## ')) return { kind: 'heading', text: block.slice(3).trim() };
      const lines = block.split('\n');
      const first = ITEM.exec(lines[0] ?? '');
      if (first === null) return { kind: 'paragraph', content: parseInline(lines.join(' ')) };
      return {
        kind: 'list',
        ordered: first.groups?.number !== undefined,
        items: lines.map((line) => parseInline(line.replace(ITEM, ''))),
      };
    }),
  };
}

const textOf = (content: readonly Inline[]): string => content.map(({ text }) => text).join('');

/** Everything an article says, for the search. */
export const plainText = ({ title, summary, blocks }: Article): string =>
  [
    title,
    summary,
    ...blocks.map((block) => {
      if (block.kind === 'list') return block.items.map(textOf).join(' ');
      return block.kind === 'paragraph' ? textOf(block.content) : block.text;
    }),
  ].join(' ');
