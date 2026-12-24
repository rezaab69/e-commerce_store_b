// Editor attributes (storefront §3.2, §12): every section and block carries stable data attributes
// naming its instance and type, so the visual editor can outline and select it in the preview.
// The runtime wraps each section in `SectionFrame`; a section puts its blocks in `Block`, or
// spreads a block's `attributes` on the block's own element.
import { createElement, type JSX, type ReactNode } from 'react';

import type { BlockAttributes } from '../definitions.ts';

export const EDITOR_ATTRIBUTES = Object.freeze({
  template: 'data-sb-template',
  sectionId: 'data-sb-section-id',
  sectionType: 'data-sb-section-type',
  blockId: 'data-sb-block-id',
  blockType: 'data-sb-block-type',
});

/** The editor attributes of a block instance. */
export function blockAttributes(block: {
  readonly id: string;
  readonly type: string;
}): BlockAttributes {
  return { 'data-sb-block-id': block.id, 'data-sb-block-type': block.type };
}

export interface SectionFrameProps {
  readonly id: string;
  readonly type: string;
  /** The template or section group it is in; given in draft mode only, for the editor. */
  readonly template?: string | undefined;
  readonly children: ReactNode;
}

/** The element around a rendered section. */
export function SectionFrame({ id, type, template, children }: SectionFrameProps): JSX.Element {
  return (
    <div data-sb-section-id={id} data-sb-section-type={type} data-sb-template={template}>
      {children}
    </div>
  );
}

/** The elements a block may be rendered as. */
export type BlockElement = 'div' | 'li' | 'article' | 'p' | 'span' | 'figure';

export interface BlockProps {
  readonly block: { readonly attributes: BlockAttributes };
  readonly as?: BlockElement;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A block's element, carrying its editor attributes. */
export function Block({ block, as = 'div', className, children }: BlockProps): JSX.Element {
  return createElement(
    as,
    { ...block.attributes, ...(className === undefined ? {} : { className }) },
    children,
  );
}
