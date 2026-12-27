/* eslint-disable @eslint-react/no-array-index-key -- an article never changes while it is shown: its parts are told apart by their place */
import { Fragment, type JSX } from 'react';

import type { Block, Inline } from '../help/markdown.ts';
import { type Locale, localPath } from '../locales.ts';

function Content({
  content,
  locale,
}: {
  readonly content: readonly Inline[];
  readonly locale: Locale;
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
          <a key={index} href={localPath(locale, `/help/${part.href}`)}>
            {part.text}
          </a>
        );
    }
  });
}

export function ArticleText({
  blocks,
  locale,
}: {
  readonly blocks: readonly Block[];
  readonly locale: Locale;
}): JSX.Element {
  return (
    <>
      {blocks.map((block, index) => {
        if (block.kind === 'paragraph') {
          return (
            <p key={index}>
              <Content content={block.content} locale={locale} />
            </p>
          );
        }
        const items = block.items.map((item, place) => (
          <li key={place}>
            <Content content={item} locale={locale} />
          </li>
        ));
        return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>;
      })}
    </>
  );
}
