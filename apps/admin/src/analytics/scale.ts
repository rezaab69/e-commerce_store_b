// The numbers of a chart's axis: round ones, from zero to at least the largest value.

/** 1, 2 or 5 times a power of ten: the smallest that is `rough` or more, and a whole number. */
function roundStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(rough, 1)));
  const factor = [1, 2, 5, 10].find((each) => each * power >= rough) ?? 10;
  return factor * power;
}

/** Zero, and up to `intervals` steps above it. */
export function axisTicks(largest: number, intervals = 4): readonly number[] {
  const step = roundStep(largest / intervals);
  const count = Math.max(1, Math.ceil(largest / step));
  return Array.from({ length: count + 1 }, (_, index) => index * step);
}

/** How much more than before, in ten thousandths; `null` when there was nothing before. */
export function changeBps(current: number, previous: number): number | null {
  return previous === 0 ? null : Math.round(((current - previous) * 10_000) / previous);
}
