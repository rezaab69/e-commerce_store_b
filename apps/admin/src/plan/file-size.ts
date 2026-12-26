/** A file's size, or the room a plan has for files, in the largest unit that keeps it above one. */
export function fileSizeOf(bytes: number, locale: string): string {
  const [unit, value] =
    bytes >= 1_000_000_000
      ? (['gigabyte', bytes / 1_000_000_000] as const)
      : bytes >= 1_000_000
        ? (['megabyte', bytes / 1_000_000] as const)
        : (['kilobyte', bytes / 1_000] as const);
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: 1 }).format(
    value,
  );
}
