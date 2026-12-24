// Contrast of two colors as WCAG 2.2 defines it (1.4.3), for the editor's warning beside a color
// that text would be hard to read in or on (storefront §12.3), and for themes' own tests.

/** The least contrast of normal text against what is behind it: WCAG AA. */
export const MIN_TEXT_CONTRAST = 4.5;

function channelLuminance(channel: number): number {
  const c = channel / 255;
  return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(color: string): number | null {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return null;
  const value = Number.parseInt(color.slice(1), 16);
  return (
    0.2126 * channelLuminance((value >> 16) & 255) +
    0.7152 * channelLuminance((value >> 8) & 255) +
    0.0722 * channelLuminance(value & 255)
  );
}

/**
 * From 1 (the same color) to 21 (black on white). `null` when either is no opaque `#rrggbb`: what
 * is behind a translucent color is not known.
 */
export function contrastRatio(first: string, second: string): number | null {
  const [a, b] = [luminance(first), luminance(second)];
  if (a === null || b === null) return null;
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Color settings and those each is read on, whichever of a pair declares it. */
export function contrastPartners(
  schema: Readonly<
    Record<string, { readonly kind: string; readonly contrastWith?: readonly string[] | undefined }>
  >,
  key: string,
): string[] {
  const partners = Object.entries(schema)
    .filter(([, descriptor]) => descriptor.contrastWith?.includes(key) === true)
    .map(([other]) => other);
  return [...new Set([...(schema[key]?.contrastWith ?? []), ...partners])];
}
