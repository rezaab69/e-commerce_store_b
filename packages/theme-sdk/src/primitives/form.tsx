// `Form` (storefront §3.2, §11): forms that stay in the store and on the draft. A search form
// submits with GET, which replaces the action's query with the form's fields, so in draft mode it
// carries the preview token in a hidden field; a POST form carries it in its address, as `Link`
// does. Only store paths are actions: a form never sends a shopper's input elsewhere.
import type { JSX, ReactNode } from 'react';

import { PREVIEW_PARAMETER } from '../preview.ts';
import { renderContext } from './context.ts';
import { linkHref } from './link.tsx';

export interface FormProps {
  /** A path of the store, such as `/search`. */
  readonly action: `/${string}`;
  readonly method?: 'get' | 'post';
  readonly children: ReactNode;
  /** For fields outside the form that name it (`form="…"`), such as a quantity elsewhere. */
  readonly id?: string;
  readonly className?: string;
  /** `search` for a search form, which makes it a landmark. */
  readonly role?: 'search';
  readonly 'aria-label'?: string;
}

/**
 * A form of the store.
 *
 * @throws {Error} for an action that is not a store path: a theme bug, not data.
 */
export function Form({
  action,
  method = 'get',
  children,
  id,
  className,
  role,
  'aria-label': label,
}: FormProps): JSX.Element {
  const { mode, previewToken } = renderContext();
  const token = mode === 'draft' ? previewToken : null;
  const href = linkHref(action, method === 'post' ? token : null);
  if (href?.startsWith('/') !== true) {
    throw new Error(`A form's action is a path of the store, not ${action}`);
  }
  return (
    <form
      action={href}
      method={method}
      {...(id === undefined ? {} : { id })}
      {...(className === undefined ? {} : { className })}
      {...(role === undefined ? {} : { role })}
      {...(label === undefined ? {} : { 'aria-label': label })}
    >
      {method === 'get' && token !== null ? (
        <input type="hidden" name={PREVIEW_PARAMETER} value={token} />
      ) : null}
      {children}
    </form>
  );
}
