/* eslint-disable @eslint-react/no-array-index-key -- an article never changes while it is shown: its parts are told apart by their place */
import { Fragment, type JSX } from 'react';

import { type Block, type Inline, parseInline } from '../help/markdown.ts';
import { type Locale, localPath } from '../locales.ts';
import { CodeBlock } from './code-block.tsx';

function Content({
  content,
  addressOf,
}: {
  readonly content: readonly Inline[];
  readonly addressOf: (href: string) => string;
}): JSX.Element[] {
  return content.map((part, index) => {
    switch (part.kind) {
      case 'text':
        return <Fragment key={index}>{part.text}</Fragment>;
      case 'strong':
        return <strong key={index}>{part.text}</strong>;
      case 'code':
        return (
          <code key={index} dir="ltr">
            {part.text}
          </code>
        );
      case 'link':
        return (
          <a key={index} href={addressOf(part.href)}>
            {part.text}
          </a>
        );
    }
  });
}

export function ArticleText({
  blocks,
  locale,
  under = '/help',
}: {
  readonly blocks: readonly Block[];
  readonly locale: Locale;
  /** The part of the site whose pages the links name. */
  readonly under?: '/help' | '/developers';
}): JSX.Element {
  const addressOf = (href: string) =>
    href.startsWith('https://') ? href : localPath(locale, `${under}/${href}`);
  return (
    <>
      {blocks.map((block, index) => {
        if (block.kind === 'heading') return <h2 key={index}>{block.text}</h2>;
        if (block.kind === 'code') return <CodeBlock key={index} text={block.text} />;
        if (block.kind === 'paragraph') {
          return (
            <p key={index}>
              <Content content={block.content} addressOf={addressOf} />
            </p>
          );
        }
        const items = block.items.map((item, place) => (
          <li key={place}>
            <Content content={item} addressOf={addressOf} />
          </li>
        ));
        return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
      })}
    </>
  );
}

/** A line from a contract, whose `names` are code; it has no links. */
export function InlineText({ text }: { readonly text: string }): JSX.Element {
  return (
    <>
      <Content content={parseInline(text)} addressOf={(href) => href} />
    </>
  );
}
