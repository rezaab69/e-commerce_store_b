import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CustomStyles } from './custom-styles.tsx';

describe('the store’s own CSS on a page', () => {
  it('is an element of its own, written as it is', () => {
    expect(renderToStaticMarkup(<CustomStyles css={'.a > .b::after { content: "&" }'} />)).toBe(
      '<style data-sb-custom-css="">.a > .b::after { content: "&" }</style>',
    );
  });

  it('cannot end the element, had it passed every check', () => {
    const markup = renderToStaticMarkup(<CustomStyles css="</style><script>alert(1)</script>" />);
    expect(markup.match(/<\/style>/g)).toHaveLength(1);
    expect(markup).not.toMatch(/^<style[^>]*><\/style>/);
  });

  it.each([null, undefined, '', '  '])('is nothing for %j', (css) => {
    expect(renderToStaticMarkup(<CustomStyles css={css} />)).toBe('');
  });
});
