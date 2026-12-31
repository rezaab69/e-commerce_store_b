// A color as a dot, beside its name or in its place on a card.
import { themeSettings } from '@sb/theme-sdk';
import type { CSSProperties, JSX } from 'react';

import { parseSwatches, type Swatches, swatchOf } from '../colors.ts';
import type { settings } from '../global-settings.ts';

/** The colors that the merchant named in the theme's settings. */
export const ownSwatches = (): Swatches => parseSwatches(themeSettings<typeof settings>().swatches);

/** `null` for a color whose look nobody told: its name stands alone. */
export function Swatch({
  name,
  own,
}: {
  readonly name: string;
  readonly own: Swatches;
}): JSX.Element | null {
  const color = swatchOf(name, own);
  return color === null ? null : (
    <span className="swatch" style={{ '--swatch': color } as CSSProperties} aria-hidden="true" />
  );
}
