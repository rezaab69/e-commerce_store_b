// Editor attributes (storefront §3.2, §12): every section and block carries stable data attributes
// naming its instance and type, so the visual editor can outline and select it in the preview.
// The runtime wraps each section in `SectionFrame`; a section puts its blocks in `Block`, or
// spreads a block's `attributes` on the block's own element. In draft mode a theme also marks
// where a setting shows (`editable`, `editableAttributes`), so that the preview shows a change of
// it at once, before the server has rendered the page again (storefront §12.3).
import { createElement, type JSX, type ReactNode } from 'react';

import type { BlockAttributes } from '../definitions.ts';
import { renderContext } from './context.ts';

export const EDITOR_ATTRIBUTES = Object.freeze({
  template: 'data-sb-template',
  sectionId: 'data-sb-section-id',
  sectionType: 'data-sb-section-type',
  blockId: 'data-sb-block-id',
  blockType: 'data-sb-block-type',
  /** The setting that is all an element holds. */
  setting: 'data-sb-setting',
  /** Attributes that hold a setting each: `data-scheme=colorScheme data-alignment=alignment`. */
  settingAttributes: 'data-sb-setting-attributes',
});

/** What `editable` and `editableAttributes` put on an element; nothing on a live page. */
export interface EditableAttributes {
  readonly 'data-sb-setting'?: string;
  readonly 'data-sb-setting-attributes'?: string;
}

const NOT_EDITABLE: EditableAttributes = Object.freeze({});

/**
 * Marks an element whose whole content is a `text`, `textarea` or `richtext` setting of its section
 * or block: `<h2 {...editable('heading')}>{settings.heading}</h2>`. For `RichText` and `Link`, pass
 * the setting's key as `setting`.
 */
export function editable(setting: string): EditableAttributes {
  const { mode, marksSettings } = renderContext();
  return mode === 'draft' || marksSettings === true ? { 'data-sb-setting': setting } : NOT_EDITABLE;
}

/**
 * Marks `data-*` attributes of an element that hold a `color_scheme`, `alignment` or `spacing`
 * setting as it is: `editableAttributes({ 'data-scheme': 'colorScheme' })`.
 */
export function editableAttributes(
  settings: Readonly<Record<`data-${string}`, string>>,
): EditableAttributes {
  if (renderContext().mode !== 'draft') return NOT_EDITABLE;
  const pairs = Object.entries(settings).map(([attribute, setting]) => `${attribute}=${setting}`);
  return { 'data-sb-setting-attributes': pairs.join(' ') };
}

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
  /** What its own style names it by (`styleKey`), when it has one or may get one. */
  readonly styleKey?: string | undefined;
  readonly children: ReactNode;
}

/** The element around a rendered section. */
export function SectionFrame({
  id,
  type,
  template,
  styleKey,
  children,
}: SectionFrameProps): JSX.Element {
  return (
    <div
      data-sb-section-id={id}
      data-sb-section-type={type}
      data-sb-template={template}
      data-sb-style={styleKey}
    >
      {children}
    </div>
  );
}

/** The elements a block may be rendered as. */
export type BlockElement = 'div' | 'li' | 'article' | 'p' | 'span' | 'figure' | 'tr';

export interface BlockProps {
  readonly block: { readonly attributes: BlockAttributes };
  readonly as?: BlockElement;
  readonly className?: string;
  readonly children: ReactNode;
  /** What the theme's styles read, such as `data-scheme`. JSX accepts these on any component. */
  readonly [attribute: `data-${string}`]: string | undefined;
}

/** A block's element, carrying its editor attributes, which none of the theme's own replaces. */
export function Block({
  block,
  as = 'div',
  className,
  children,
  ...data
}: BlockProps): JSX.Element {
  return createElement(
    as,
    { ...data, ...block.attributes, ...(className === undefined ? {} : { className }) },
    children,
  );
}
