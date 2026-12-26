// `CustomHtml` (storefront §3.2, §15): the one way a theme shows an `html` setting, in a sandboxed
// frame apart from the page.
import type { JSX } from 'react';

import { HtmlFrame } from '../client/html-frame.tsx';
import { renderContext } from './context.ts';

export interface CustomHtmlProps {
  /** An `html` setting, as the merchant wrote it. */
  readonly html: string | null;
  /** What it shows, for assistive technology. */
  readonly title: string;
}

export function CustomHtml({ html, title }: CustomHtmlProps): JSX.Element | null {
  if (html === null || html.trim() === '') return null;
  return <HtmlFrame html={html} title={title} inPreview={renderContext().mode === 'draft'} />;
}
