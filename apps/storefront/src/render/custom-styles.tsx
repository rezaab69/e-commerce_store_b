// The store's own CSS on its themed pages (storefront §15; THM-012, P5.5.4).
import type { JSX } from 'react';

/**
 * The store's own CSS (storefront §15), after the theme's. The API checked it when it was written
 * and the resolver again for this page (`forbiddenCss`). An element of its own rather than one of
 * React's stylesheets, which stay in the document once they are there: a preview shows the CSS as it
 * is now. React writes it so that it cannot end the element.
 */
export function CustomStyles({ css }: { readonly css: unknown }): JSX.Element | null {
  if (typeof css !== 'string' || css.trim() === '') return null;
  return <style data-sb-custom-css="">{css}</style>;
}
