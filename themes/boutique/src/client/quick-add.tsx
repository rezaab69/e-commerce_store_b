'use client';
// Buying from a card (P5-WP10): its button asks for the size and the color, then puts the piece into the
// cart. Until the script runs, and for a piece whose choices a list does not have, it is a link to the
// product's page. Nothing is chosen for the shopper: a size nobody picked comes back as a return.
import { useCart } from '@sb/theme-sdk/client';
import { type JSX, type MouseEvent, type ReactNode, useId, useState } from 'react';

import { Sheet } from './sheet.tsx';

export interface QuickVariant {
  readonly id: string;
  readonly options: readonly string[];
  readonly available: boolean;
}

export interface QuickOption {
  readonly name: string;
  readonly values: readonly { readonly value: string; readonly swatch?: ReactNode }[];
  /** "Choose a size", said while it is not. */
  readonly choose: string;
}

export interface QuickAddLabels {
  readonly add: string;
  readonly adding: string;
  readonly soldOut: string;
  readonly close: string;
  readonly details: string;
  readonly failed: string;
}

type Picked = readonly (string | null)[];

/** Whether some variant can be bought that has `value` for option `index` and what else is picked. */
export function canChoose(
  variants: readonly QuickVariant[],
  picked: Picked,
  index: number,
  value: string,
): boolean {
  return variants.some(
    ({ available, options }) =>
      available &&
      options.every((option, at) =>
        at === index ? option === value : (picked[at] ?? option) === option,
      ),
  );
}

/** A click that asks for a new tab or window, or another button's. */
function opensElsewhere(event: MouseEvent): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function Choices({
  options,
  variants,
  labels,
  onAdded,
}: {
  readonly options: readonly QuickOption[];
  readonly variants: readonly QuickVariant[];
  readonly labels: QuickAddLabels;
  readonly onAdded: () => void;
}): JSX.Element {
  const { add } = useCart();
  const id = useId();
  const [picked, setPicked] = useState<Picked>(() =>
    // The only color of a piece is no choice.
    options.map(({ values }) => (values.length === 1 ? (values[0]?.value ?? null) : null)),
  );
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async () => {
    const missing = picked.indexOf(null);
    const variant = variants.find((one) =>
      one.options.every((option, at) => option === picked[at]),
    );
    if (missing !== -1 || variant?.available !== true) {
      setProblem(options[missing]?.choose ?? labels.soldOut);
      return;
    }
    setAdding(true);
    setProblem(null);
    const { ok, message } = await add({ variantId: variant.id, quantity: 1 });
    setAdding(false);
    if (ok) onAdded();
    else setProblem(message ?? labels.failed);
  };

  return (
    <form
      className="quick-add__choices"
      onSubmit={(event) => {
        event.preventDefault();
        if (!adding) void submit();
      }}
    >
      {options.map(({ name, values }, index) => (
        <fieldset className="picker__group" key={name}>
          <legend className="field__label">{name}</legend>
          <div className="picker__values">
            {values.map(({ value, swatch }) => {
              const isOffered = canChoose(variants, picked, index, value);
              return (
                <label
                  key={value}
                  className="picker__value"
                  data-state={isOffered ? 'available' : 'sold-out'}
                  data-swatch={swatch === undefined ? undefined : ''}
                >
                  <input
                    type="radio"
                    name={`${id}-${String(index)}`}
                    value={value}
                    checked={picked[index] === value}
                    onChange={() => {
                      setProblem(null);
                      setPicked(picked.map((own, at) => (at === index ? value : own)));
                    }}
                  />
                  {swatch}
                  <span>{value}</span>
                  {isOffered ? null : (
                    <>
                      {' '}
                      <span className="visually-hidden">{labels.soldOut}</span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <button type="submit" className="button button--full" aria-busy={adding}>
        {adding ? labels.adding : labels.add}
      </button>
      {/* Always there, so that assistive technology announces what appears in it. */}
      <p className="quick-add__problem" role="alert">
        {problem}
      </p>
    </form>
  );
}

export function QuickAdd({
  link,
  href,
  title,
  picture,
  price,
  options,
  variants,
  labels,
}: {
  /** To the product's page, which the button is without a script. */
  readonly link: ReactNode;
  readonly href: string;
  readonly title: string;
  readonly picture: ReactNode;
  readonly price: ReactNode;
  readonly options: readonly QuickOption[];
  readonly variants: readonly QuickVariant[];
  readonly labels: QuickAddLabels;
}): JSX.Element {
  const { add, open: openCart } = useCart();
  const [open, setOpen] = useState(false);
  const [only] = variants;

  const onLinkClick = (event: MouseEvent) => {
    if (opensElsewhere(event) || only === undefined) return;
    event.preventDefault();
    if (options.length > 0) {
      setOpen(true);
      return;
    }
    // Nothing to choose: into the cart it goes.
    void add({ variantId: only.id, quantity: 1 }).then(({ ok }) => {
      if (ok) openCart();
      else setOpen(true);
    });
  };

  return (
    <>
      {/* The link inside takes the keyboard; its click arrives here. */}
      <span className="quick-add" onClick={onLinkClick}>
        {link}
      </span>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={title}
        closeLabel={labels.close}
        side="center"
      >
        <div className="quick-add__sheet">
          <div className="quick-add__picture">{picture}</div>
          <div className="quick-add__side">
            {price}
            <Choices
              options={options}
              variants={variants}
              labels={labels}
              onAdded={() => {
                setOpen(false);
                openCart();
              }}
            />
            <a className="link-more" href={href}>
              {labels.details}
            </a>
          </div>
        </div>
      </Sheet>
    </>
  );
}
