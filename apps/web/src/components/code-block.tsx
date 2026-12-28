import type { JSX } from 'react';

/**
 * Code reads from left to right in every language. It takes the focus, because a part that scrolls
 * must be reachable with the keyboard (axe: scrollable-region-focusable).
 */
export function CodeBlock({ text }: { readonly text: string }): JSX.Element {
  return (
    <pre dir="ltr" tabIndex={0}>
      <code>{text}</code>
    </pre>
  );
}
