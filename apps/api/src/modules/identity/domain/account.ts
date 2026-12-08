// Values of a user account that need the same form wherever they are compared or stored.

/** The form used to count attempts per account: emails compare case-insensitively (citext). */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * The supported locale closest to `requested`: the same locale, else the same language, else the
 * first supported one (the source language).
 */
export function preferredLocale(
  requested: string | undefined,
  supported: readonly [string, ...string[]],
): string {
  const [fallback] = supported;
  if (requested === undefined) return fallback;
  let canonical: string;
  try {
    [canonical = fallback] = Intl.getCanonicalLocales(requested);
  } catch {
    return fallback;
  }
  const exact = supported.find((locale) => locale.toLowerCase() === canonical.toLowerCase());
  if (exact !== undefined) return exact;
  const language = canonical.split('-')[0];
  return supported.find((locale) => locale === language) ?? fallback;
}
