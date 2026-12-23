// The units of an order's lines that a dialog is about, as its fields hold them.
import type { Order } from '../api.ts';

/** Units by line, as typed. */
export type UnitValues = Readonly<Record<string, string>>;

type Line = Order['lines'][number];

export const refundableOf = ({ quantity, refundedQuantity }: Line): number =>
  quantity - refundedQuantity;

/** A whole number from zero to `max`; an empty field is none. `null` for anything else. */
export function unitsOf(text: string, max: number): number | null {
  const typed = text.trim();
  if (typed === '') return 0;
  const units = Number(typed);
  // Written as a number is written: neither `1e1` nor `0x1`.
  const isWhole = Number.isInteger(units) && String(units) === typed;
  return isWhole && units >= 0 && units <= max ? units : null;
}

export type Units =
  | { readonly ok: true; readonly lines: { readonly lineId: string; readonly quantity: number }[] }
  /** The lines whose number is wrong. */
  | { readonly ok: false; readonly wrong: readonly string[] };

/** The lines with units chosen, each within what `maxOf` allows. */
export function chosenUnits(
  lines: readonly Line[],
  values: UnitValues,
  maxOf: (line: Line) => number,
): Units {
  const chosen = lines.map((line) => ({
    lineId: line.id,
    quantity: unitsOf(values[line.id] ?? '', maxOf(line)),
  }));
  const wrong = chosen.flatMap(({ lineId, quantity }) => (quantity === null ? [lineId] : []));
  if (wrong.length > 0) return { ok: false, wrong };
  return {
    ok: true,
    lines: chosen.flatMap(({ lineId, quantity }) =>
      quantity === null || quantity === 0 ? [] : [{ lineId, quantity }],
    ),
  };
}
