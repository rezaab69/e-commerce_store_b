'use client';
// The size guide of a product (P5-WP10): the merchant's chart in centimetres or inches, and the size
// that fits what a shopper measured, which the page's picker then takes. The measurements stay in the
// page: nothing is sent or kept.
import { useProduct, variantFor } from '@sb/theme-base/kit/client';
import { type JSX, type ReactNode, useId, useState } from 'react';

import {
  converted,
  type LengthUnit,
  type Measure,
  measuredColumns,
  type SizeChart,
  sizeFor,
  westernDigits,
} from '../size-chart.ts';
import { shownNumber } from './numbers.ts';
import { Sheet } from './sheet.tsx';

export interface SizeGuideLabels {
  readonly open: string;
  readonly close: string;
  readonly unit: string;
  readonly units: Readonly<Record<LengthUnit, string>>;
  readonly find: string;
  readonly findHelp: string;
  /** "Your size is M", for each size of the chart. */
  readonly fits: Readonly<Record<string, string>>;
  readonly none: string;
  /** "Choose size M", for each size of the chart. */
  readonly choose: Readonly<Record<string, string>>;
}

const UNITS = ['cm', 'in'] as const;

/** A length as typed, in the chart's unit; `null` for none. */
function lengthOf(typed: string, unit: LengthUnit, chartUnit: LengthUnit): number | null {
  const text = westernDigits(typed).replace(',', '.').trim();
  if (!/^\d{1,3}(?:\.\d{1,2})?$/u.test(text) || Number(text) === 0) return null;
  return converted(Number(text), unit, chartUnit);
}

interface Chosen {
  readonly unit: LengthUnit;
  /** What the shopper typed, by column. */
  readonly typed: Readonly<Record<number, string>>;
}

interface GuideProps {
  readonly chart: SizeChart;
  readonly chartUnit: LengthUnit;
  /** Which option of the product is its size; `null` when none is. */
  readonly sizeOption: number | null;
  readonly labels: SizeGuideLabels;
  /** How to measure, in the merchant's words. */
  readonly children: ReactNode;
}

/** The open guide: only the browser renders it, with numbers in the digits of the page. */
function Guide({
  chart,
  chartUnit,
  sizeOption,
  labels,
  children,
  chosen: { unit, typed },
  onChange,
  onDone,
}: GuideProps & {
  readonly chosen: Chosen;
  readonly onChange: (chosen: Chosen) => void;
  readonly onDone: () => void;
}): JSX.Element {
  const { variants, selected, select } = useProduct();
  const id = useId();
  const compared = measuredColumns(chart);
  const lengths = chart.columns.map((_, index) => lengthOf(typed[index] ?? '', unit, chartUnit));
  const isAsked = lengths.some((length) => length !== null);
  const size = sizeFor(chart, lengths);
  const offered =
    size === null || sizeOption === null || variants.every((v) => v.options[sizeOption] !== size)
      ? null
      : variantFor(variants, selected, sizeOption, size);

  const shown = (measure: Measure | string): string => {
    if (typeof measure === 'string') return measure;
    const low = shownNumber(converted(measure.low, chartUnit, unit));
    const high = shownNumber(converted(measure.high, chartUnit, unit));
    return low === high ? low : `${low}–${high}`;
  };

  return (
    <div className="size-guide">
      <fieldset className="size-guide__units">
        <legend className="visually-hidden">{labels.unit}</legend>
        {UNITS.map((one) => (
          <label key={one}>
            <input
              type="radio"
              name={`${id}-unit`}
              checked={unit === one}
              onChange={() => {
                onChange({ unit: one, typed });
              }}
            />
            <span>{labels.units[one]}</span>
          </label>
        ))}
      </fieldset>
      {/* It scrolls sideways on a phone, and the keyboard scrolls it too. */}
      <div className="size-guide__chart" tabIndex={0} role="group" aria-label={labels.open}>
        <table>
          <thead>
            <tr>
              {[chart.corner, ...chart.columns].map((name, index) => (
                <th key={`${String(index)}:${name}`} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {chart.rows.map((row) => (
              <tr key={row.size} data-fits={row.size === size ? '' : undefined}>
                <th scope="row">{row.size}</th>
                {row.cells.map((cell, index) => (
                  <td key={chart.columns[index]}>
                    <bdi>{shown(cell)}</bdi>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {compared.length === 0 ? null : (
        <div className="size-guide__finder">
          <h3 className="h4">{labels.find}</h3>
          <p>{labels.findHelp}</p>
          <div className="size-guide__fields">
            {compared.map((index) => (
              <div className="field" key={index}>
                <label className="field__label" htmlFor={`${id}-${String(index)}`}>
                  {chart.columns[index]}
                </label>
                <input
                  className="input"
                  id={`${id}-${String(index)}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={typed[index] ?? ''}
                  onChange={(event) => {
                    onChange({ unit, typed: { ...typed, [index]: event.target.value } });
                  }}
                />
              </div>
            ))}
          </div>
          <p className="size-guide__answer" role="status">
            {isAsked ? (size === null ? labels.none : labels.fits[size]) : null}
          </p>
          {offered === null || size === null ? null : (
            <button
              type="button"
              className="button"
              onClick={() => {
                select(offered);
                onDone();
              }}
            >
              {labels.choose[size]}
            </button>
          )}
        </div>
      )}
      {children}
    </div>
  );
}

export function SizeGuide(props: GuideProps): JSX.Element {
  const { chartUnit, labels } = props;
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Chosen>({ unit: chartUnit, typed: {} });
  const close = () => {
    setOpen(false);
  };
  return (
    <>
      <button
        type="button"
        className="text-button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        {labels.open}
      </button>
      <Sheet
        open={open}
        onClose={close}
        title={labels.open}
        closeLabel={labels.close}
        side="center"
      >
        <Guide {...props} chosen={chosen} onChange={setChosen} onDone={close} />
      </Sheet>
    </>
  );
}
