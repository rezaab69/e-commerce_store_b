/** How much more than before, in ten thousandths; `null` when there was nothing before. */
export function changeBps(current: number, previous: number): number | null {
  return previous === 0 ? null : Math.round(((current - previous) * 10_000) / previous);
}
