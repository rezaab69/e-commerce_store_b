// What a failing section shows in draft mode, so the merchant sees where it is (storefront §6
// step 7). Shoppers never see it.
import type { JSX } from 'react';

export function SectionPlaceholder({ message }: { readonly message: string }): JSX.Element {
  return (
    <div
      role="note"
      data-sb-section-error=""
      style={{
        padding: '1rem',
        marginBlock: '0.5rem',
        border: '2px dashed currentColor',
        borderRadius: '0.5rem',
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      {message}
    </div>
  );
}
