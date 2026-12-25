import type { JSX } from 'react';

import { HONEYPOT_FIELD } from './shopper-form.ts';

/**
 * The field that catches programs which fill in every one (`HONEYPOT_FIELD`): off the screen, out of
 * the tab order and hidden from assistive technology, so that no shopper fills it in.
 */
export function HoneypotField(): JSX.Element {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inlineSize: '1px',
        blockSize: '1px',
        overflow: 'hidden',
        clipPath: 'inset(50%)',
      }}
    >
      <input type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" />
    </div>
  );
}
