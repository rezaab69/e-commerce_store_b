// `Link` (storefront §3.2, §11): links that are safe and preview-aware. Only web, email, telephone
// and store-relative addresses are rendered as links; while previewing, links within the store
// carry the preview token so the preview stays on the draft.
import type { JSX, ReactNode } from 'react';

import { PREVIEW_PARAMETER } from '../preview.ts';
import type { ResolvedLink } from '../settings.ts';
import { renderContext } from './context.ts';
import { editable } from './editor.tsx';

const BASE = 'https://store.invalid';

/**
 * The address to render for `href`, or `null` for one that must not be a link (a script, a data
 * address, a protocol-relative address). In draft mode, store-relative addresses get the preview
 * token, keeping their query and fragment.
 */
export function linkHref(href: string, previewToken: string | null): string | null {
  const trimmed = href.trim();
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.includes('\\')) return null;
    if (previewToken === null) return trimmed;
    const url = new URL(trimmed, BASE);
    url.searchParams.set(PREVIEW_PARAMETER, previewToken);
    return `${url.pathname}${url.search}${url.hash}`;
  }
  if (!URL.canParse(trimmed)) return null;
  const { protocol } = new URL(trimmed);
  return ['http:', 'https:', 'mailto:', 'tel:'].includes(protocol) ? trimmed : null;
}

export interface LinkProps {
  /** An address, or a link setting's value; `null` renders the content without a link. */
  readonly to: string | ResolvedLink | null;
  readonly children: ReactNode;
  readonly className?: string;
  /** For links whose text alone does not say where they go. */
  readonly 'aria-label'?: string;
  /** The key of the setting that is all it holds, for the editor's preview (`editable`). */
  readonly setting?: string;
}

export function Link({
  to,
  children,
  className,
  'aria-label': label,
  setting,
}: LinkProps): JSX.Element {
  const { mode, previewToken } = renderContext();
  const href =
    to === null
      ? null
      : linkHref(typeof to === 'string' ? to : to.href, mode === 'draft' ? previewToken : null);
  const shared = {
    ...(className === undefined ? {} : { className }),
    ...(label === undefined ? {} : { 'aria-label': label }),
    ...(setting === undefined ? {} : editable(setting)),
  };
  if (href === null) return <span {...shared}>{children}</span>;
  return (
    <a href={href} {...shared}>
      {children}
    </a>
  );
}
