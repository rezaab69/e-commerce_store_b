'use client';
// The product page's interactive parts (SFR-003; storefront §14 Performance: client components
// only for interaction). The server renders everything shoppers read — prices through the SDK's
// `Price`, images through `Image`, text in the store's language — and passes it here; these
// components only choose what to show for the variant picked, so no money is formatted and no
// text is written in the browser.
//
// The chosen variant follows the address: `?variant=<id>` picks it when the page loads, and
// picking another replaces the parameter without a new history entry, so the address can be
// shared. The server renders the first available variant; the browser reads the address as it
// hydrates, so the server's markup and the first render in the browser agree.
import { useCart } from '@sb/theme-sdk/client';
import {
  type ChangeEvent,
  createContext,
  type JSX,
  type ReactNode,
  use,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { MinusIcon, PlusIcon } from '../components/icons.tsx';

/** What the browser needs of a variant. */
export interface ClientVariant {
  readonly id: string;
  readonly options: readonly string[];
  readonly available: boolean;
  readonly imageId: string | null;
  /** Variants with the same prices share a key, and so a rendered price. */
  readonly priceKey: string;
}

/** A product has at least one variant. */
export type ClientVariants = readonly [ClientVariant, ...ClientVariant[]];

export interface ProductState {
  readonly variants: ClientVariants;
  readonly selected: ClientVariant;
  /** The variant the server rendered. */
  readonly initial: ClientVariant;
  readonly select: (variant: ClientVariant) => void;
  readonly mediaId: string | null;
  readonly showMedia: (id: string) => void;
  readonly quantity: number;
  readonly setQuantity: (quantity: number) => void;
  /** The buy form's `id`, which fields elsewhere on the page name in their `form` attribute. */
  readonly formId: string;
}

const ProductContext = createContext<ProductState | null>(null);

/** The product's state, for the client components a theme adds to its page (P5-WP10). */
export function useProduct(): ProductState {
  const state = use(ProductContext);
  if (state === null) throw new Error('A product field rendered outside its ProductProvider');
  return state;
}

/** The query parameter that names the chosen variant. */
const VARIANT_PARAMETER = 'variant';

const noSubscription = () => () => undefined;

/** `false` while the server renders and the browser hydrates, `true` after. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

function onHistory(change: () => void): () => void {
  window.addEventListener('popstate', change);
  return () => {
    window.removeEventListener('popstate', change);
  };
}

/** The variant the address names; none on the server, where pages are the same for everyone. */
function useAddressVariant(): string | null {
  return useSyncExternalStore(
    onHistory,
    () => new URLSearchParams(window.location.search).get(VARIANT_PARAMETER),
    () => null,
  );
}

export function ProductProvider({
  variants,
  initialVariantId,
  initialMediaId,
  formId,
  children,
}: {
  readonly variants: ClientVariants;
  readonly initialVariantId: string;
  readonly initialMediaId: string | null;
  readonly formId: string;
  readonly children: ReactNode;
}): JSX.Element {
  // What the shopper picked here, which wins over the address and the server's choice.
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [chosenMedia, setChosenMedia] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const addressId = useAddressVariant();

  const state = useMemo((): ProductState => {
    const byId = (id: string | null) => variants.find((variant) => variant.id === id);
    const initial = byId(initialVariantId) ?? variants[0];
    const selected = byId(chosenId) ?? byId(addressId) ?? initial;
    return {
      variants,
      selected,
      initial,
      select: (variant) => {
        setChosenId(variant.id);
        if (variant.imageId !== null) setChosenMedia(variant.imageId);
        const url = new URL(window.location.href);
        url.searchParams.set(VARIANT_PARAMETER, variant.id);
        window.history.replaceState(window.history.state, '', url);
      },
      mediaId: chosenMedia ?? selected.imageId ?? initialMediaId,
      showMedia: setChosenMedia,
      quantity,
      setQuantity,
      formId,
    };
  }, [
    variants,
    chosenId,
    addressId,
    initialVariantId,
    chosenMedia,
    initialMediaId,
    quantity,
    formId,
  ]);

  return <ProductContext value={state}>{children}</ProductContext>;
}

/** The price of the chosen variant, from the prices the server rendered. */
export function VariantPrice({
  prices,
}: {
  readonly prices: Readonly<Record<string, ReactNode>>;
}): JSX.Element {
  const { selected } = useProduct();
  return (
    <div className="product__price" aria-live="polite">
      {prices[selected.priceKey]}
    </div>
  );
}

/** What picking `value` for option `index` would give, with the other options as they are. */
export function optionState(
  variants: readonly ClientVariant[],
  selected: ClientVariant,
  index: number,
  value: string,
): 'available' | 'sold-out' | 'unavailable' {
  const match = variants.find((variant) =>
    variant.options.every((option, at) =>
      at === index ? option === value : option === selected.options[at],
    ),
  );
  if (match === undefined) return 'unavailable';
  return match.available ? 'available' : 'sold-out';
}

/**
 * The variant to show when option `index` becomes `value`: the one that keeps the other options,
 * otherwise the first available one with that value, otherwise the first with it.
 */
export function variantFor(
  variants: readonly ClientVariant[],
  selected: ClientVariant,
  index: number,
  value: string,
): ClientVariant | null {
  const wanted = selected.options.map((option, at) => (at === index ? value : option));
  const exact = variants.find(({ options }) =>
    options.every((option, at) => option === wanted[at]),
  );
  if (exact !== undefined) return exact;
  const withValue = variants.filter(({ options }) => options[index] === value);
  return withValue.find(({ available }) => available) ?? withValue[0] ?? null;
}

export interface PickerOption {
  readonly name: string;
  readonly values: readonly {
    readonly value: string;
    /** The value with "sold out" and "unavailable", in the store's language. */
    readonly soldOut: string;
    readonly unavailable: string;
    /** A color or a picture shown beside the value's button text, which still names it. */
    readonly swatch?: ReactNode;
  }[];
}

/**
 * The buy form's field for option `index`. The store finds the variant by these when the form is
 * sent before this script runs; afterwards the hidden `id` names it.
 */
const optionField = (index: number) => `option.${String(index)}`;

/** The values picked on the screen, one per option; what cannot be read is left out. */
function pickedValues(picker: HTMLElement, count: number): (string | undefined)[] {
  return Array.from({ length: count }, (_, index) => {
    const name = optionField(index);
    const field = picker.querySelector<HTMLInputElement | HTMLSelectElement>(
      `select[name="${name}"], input[name="${name}"]:checked`,
    );
    return field?.value;
  });
}

/**
 * One group per option. Values that would give a sold-out variant say so; a combination that does
 * not exist cannot be picked as buttons and says so in the dropdown.
 */
export function VariantPicker({
  options,
  style,
  soldOutLabel,
  showChosen = false,
}: {
  readonly options: readonly PickerOption[];
  readonly style: 'buttons' | 'dropdown';
  /** Whether the value picked stands beside the name of its option. */
  readonly showChosen?: boolean;
  /** "Sold out", shown beside a sold-out value's button. */
  readonly soldOutLabel: string;
}): JSX.Element {
  const { variants, selected, initial, select, formId } = useProduct();
  const id = useId();
  const pickerRef = useRef<HTMLDivElement>(null);
  const startedRef = useRef(false);
  const choose = (index: number, value: string) => {
    const variant = variantFor(variants, selected, index, value);
    if (variant !== null) select(variant);
  };

  // What was picked before this script ran is on the screen, and React keeps the page as it is: the
  // choice is taken over once, or the form would add the server's variant instead.
  useEffect(() => {
    if (startedRef.current || pickerRef.current === null) return;
    startedRef.current = true;
    const picked = pickedValues(pickerRef.current, initial.options.length);
    const changed = picked.findIndex(
      (value, index) => value !== undefined && value !== initial.options[index],
    );
    const value = picked[changed];
    if (value === undefined) return;
    const variant =
      variants.find(({ options: own }) => own.every((option, at) => option === picked[at])) ??
      variantFor(variants, initial, changed, value);
    if (variant !== null) select(variant);
  }, [variants, initial, select]);

  return (
    <div className="picker" ref={pickerRef}>
      {options.map((option, index) => {
        const states = option.values.map(
          ({ value }) => [value, optionState(variants, selected, index, value)] as const,
        );
        const stateOf = new Map(states);
        if (style === 'dropdown') {
          const selectId = `${id}-${String(index)}`;
          return (
            <div className="field" key={option.name}>
              <label className="field__label" htmlFor={selectId}>
                {option.name}
              </label>
              <select
                className="select"
                id={selectId}
                name={optionField(index)}
                form={formId}
                value={selected.options[index]}
                onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                  choose(index, event.target.value);
                }}
              >
                {option.values.map(({ value, soldOut, unavailable }) => (
                  <option key={value} value={value}>
                    {stateOf.get(value) === 'available'
                      ? value
                      : stateOf.get(value) === 'sold-out'
                        ? soldOut
                        : unavailable}
                  </option>
                ))}
              </select>
            </div>
          );
        }
        return (
          <fieldset className="picker__group" key={option.name}>
            <legend className="field__label">
              {option.name}
              {showChosen ? (
                // The field picked says it already.
                <span className="picker__chosen" aria-hidden="true">
                  {' '}
                  {selected.options[index]}
                </span>
              ) : null}
            </legend>
            <div className="picker__values">
              {option.values.map(({ value, swatch }) => {
                const state = stateOf.get(value);
                return (
                  <label
                    className="picker__value"
                    key={value}
                    data-state={state}
                    data-swatch={swatch === undefined ? undefined : ''}
                  >
                    <input
                      type="radio"
                      name={optionField(index)}
                      form={formId}
                      value={value}
                      checked={selected.options[index] === value}
                      disabled={state === 'unavailable'}
                      onChange={() => {
                        choose(index, value);
                      }}
                    />
                    {swatch}
                    <span>{value}</span>
                    {state === 'sold-out' ? (
                      // The space keeps "Blue" and "Sold out" apart in the accessible name.
                      <>
                        {' '}
                        <span className="visually-hidden">{soldOutLabel}</span>
                      </>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}

export interface GallerySlide {
  readonly id: string;
  /** The large image, rendered by the server. */
  readonly image: ReactNode;
  readonly thumbnail: ReactNode;
  /** "Show image 2 of 5", in the store's language. */
  readonly label: string;
}

/** One large image and a row of thumbnails; the chosen variant's image comes forward. */
export function Gallery({
  slides,
  label,
}: {
  readonly slides: readonly GallerySlide[];
  readonly label: string;
}): JSX.Element | null {
  const { mediaId, showMedia } = useProduct();
  const current = slides.find(({ id }) => id === mediaId) ?? slides[0];
  if (current === undefined) return null;
  return (
    <div className="gallery" role="group" aria-label={label}>
      <div className="media gallery__main">{current.image}</div>
      {slides.length < 2 ? null : (
        <ul className="gallery__thumbnails">
          {slides.map((slide) => (
            <li key={slide.id}>
              <button
                type="button"
                className="gallery__thumbnail media"
                aria-label={slide.label}
                aria-pressed={slide.id === current.id}
                onClick={() => {
                  showMedia(slide.id);
                }}
              >
                {slide.thumbnail}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The quantity to buy, with buttons to change it; part of the buy form wherever it stands. */
export function QuantityField({
  label,
  decrease,
  increase,
}: {
  readonly label: string;
  readonly decrease: string;
  readonly increase: string;
}): JSX.Element {
  const { quantity, setQuantity, formId } = useProduct();
  const id = useId();
  return (
    <div className="field quantity">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="quantity__control">
        <button
          type="button"
          className="icon-button"
          aria-label={decrease}
          disabled={quantity <= 1}
          onClick={() => {
            setQuantity(Math.max(1, quantity - 1));
          }}
        >
          <MinusIcon />
        </button>
        <input
          className="input quantity__input"
          id={id}
          type="number"
          name="quantity"
          form={formId}
          min={1}
          max={999}
          inputMode="numeric"
          value={quantity}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            const next = Number.parseInt(event.target.value, 10);
            setQuantity(Number.isNaN(next) ? 1 : Math.min(999, Math.max(1, next)));
          }}
        />
        <button
          type="button"
          className="icon-button"
          aria-label={increase}
          disabled={quantity >= 999}
          onClick={() => {
            setQuantity(Math.min(999, quantity + 1));
          }}
        >
          <PlusIcon />
        </button>
      </div>
    </div>
  );
}

/**
 * The buy form's fields: the chosen variant and the buttons, which say "Sold out" for a variant
 * that cannot be bought. Without JavaScript the server's variant list stands in for the hidden
 * field (`noscript` in the section), and the form posts to `/cart/add`; until the script runs it
 * posts there too, with the picker's values; afterwards the product is added from the page, which
 * then shows the cart.
 */
export function BuyFields({
  addLabel,
  soldOutLabel,
  buyNowLabel,
  addingLabel,
  failedLabel,
}: {
  readonly addLabel: string;
  readonly soldOutLabel: string;
  /** Shown when the merchant offers the buy-it-now button. */
  readonly buyNowLabel: string | null;
  readonly addingLabel: string;
  /** Said when the store did not answer; otherwise it says itself why it refused. */
  readonly failedLabel: string;
}): JSX.Element {
  const { selected } = useProduct();
  const hydrated = useHydrated();
  const { add, open } = useCart();
  const fieldsRef = useRef<HTMLDivElement>(null);
  // A second press while adding is ignored; the button stays enabled, so it keeps the focus that
  // the cart's drawer gives back.
  const busyRef = useRef(false);
  const [adding, setAdding] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  // The form is the server's; its submission is taken over once the page is in the browser.
  useEffect(() => {
    const form = fieldsRef.current?.closest('form');
    if (form === null || form === undefined) return undefined;
    const submitting = async () => {
      const data = new FormData(form);
      const variantId = data.get('id');
      busyRef.current = true;
      setAdding(true);
      setRefusal(null);
      const { ok, message } = await add({
        variantId: typeof variantId === 'string' ? variantId : '',
        quantity: Number(data.get('quantity') ?? '1'),
      });
      busyRef.current = false;
      setAdding(false);
      if (ok) open();
      else setRefusal(message ?? failedLabel);
    };
    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      if (!busyRef.current) void submitting();
    };
    form.addEventListener('submit', onSubmit);
    return () => {
      form.removeEventListener('submit', onSubmit);
    };
  }, [add, open, failedLabel]);

  return (
    <div className="buy-buttons" ref={fieldsRef}>
      {hydrated ? <input type="hidden" name="id" value={selected.id} /> : null}
      <button
        type="submit"
        className="button button--full"
        disabled={!selected.available}
        aria-busy={adding}
      >
        {selected.available ? (adding ? addingLabel : addLabel) : soldOutLabel}
      </button>
      {buyNowLabel === null || !selected.available ? null : (
        <button
          type="submit"
          name="checkout"
          value="1"
          className="button button--secondary button--full"
        >
          {buyNowLabel}
        </button>
      )}
      {refusal === null ? null : (
        <p className="notice" role="alert">
          {refusal}
        </p>
      )}
    </div>
  );
}
