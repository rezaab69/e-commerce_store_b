// `RichText` (storefront §3.2, §4): renders HTML that was sanitized before it reached the theme —
// product and collection descriptions by the API on write, `richtext` settings when their template
// is saved. Its type, `RichTextHtml`, can only be created by the runtime, so a theme cannot pass
// arbitrary markup.
import type { JSX } from 'react';

import type { RichTextHtml } from '../data/types.ts';

export interface RichTextProps {
  readonly html: RichTextHtml | null;
  readonly className?: string;
}

export function RichText({ html, className }: RichTextProps): JSX.Element | null {
  if (html === null || html === '') return null;
  return (
    <div
      {...(className === undefined ? {} : { className })}
      // The value is sanitized HTML by construction (RichTextHtml); this is the one place themes
      // render markup (security §6.4).
      // nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- RichTextHtml is made only by the runtime's trustedHtml, from HTML sanitized on write
      dangerouslySetInnerHTML={{ __html: html }} // eslint-disable-line @eslint-react/dom-no-dangerously-set-innerhtml -- see above
    />
  );
}
