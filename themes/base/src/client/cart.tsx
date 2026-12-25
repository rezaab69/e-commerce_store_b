'use client';
// The shopper's cart in the browser (storefront §9; P4.2.4): its size in the header, a drawer, and
// its contents, which the drawer and the cart's page share. Public pages are the same for everyone,
// so all of it arrives through `useCart` once the page is loaded. The theme's text comes from the
// server; amounts and what is said about the cart come from the store, ready to show. A quantity
// shows at once, and the amounts follow when the store has answered.
import { type ShownCart, type ShownCartLine, useCart } from '@sb/theme-sdk/client';
import {
  type JSX,
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';

import { CloseIcon, MinusIcon, PlusIcon } from '../components/icons.tsx';

export interface CartLabels {
  readonly title: string;
  readonly loading: string;
  readonly empty: string;
  readonly unavailable: string;
  readonly failed: string;
  readonly retry: string;
  readonly changes: string;
  readonly dismiss: string;
  readonly quantity: string;
  readonly decrease: string;
  readonly increase: string;
  readonly remove: string;
  readonly unitPrice: string;
  readonly formerPrice: string;
  readonly subtotal: string;
  readonly discount: string;
  readonly total: string;
  readonly later: string;
  /** Instead of `later` where the prices include tax (TAX-001). */
  readonly laterWithTax: string;
  readonly note: string;
  readonly discountCode: string;
  readonly applyCode: string;
}

/** The number of items beside the cart's icon; nothing until it is known, or while it is empty. */
export function CartCount(): JSX.Element | null {
  const { cart, pending } = useCart();
  if (cart === null || cart.itemCount === 0) return null;
  const shown = new Intl.NumberFormat(document.documentElement.lang).format(cart.itemCount);
  return (
    <>
      <span className="cart-count" aria-hidden="true">
        {shown}
      </span>{' '}
      <span className="visually-hidden">{pending ? shown : cart.announcement}</span>
    </>
  );
}

function Price({
  line,
  labels,
}: {
  readonly line: ShownCartLine;
  readonly labels: CartLabels;
}): JSX.Element {
  return (
    <p className="cart-line__price">
      <span className="visually-hidden">{labels.unitPrice}</span> <span>{line.unitPrice}</span>
      {line.compareAtPrice === null ? null : (
        <>
          {' '}
          <span className="visually-hidden">{labels.formerPrice}</span> <s>{line.compareAtPrice}</s>
        </>
      )}
    </p>
  );
}

function LineQuantity({
  line,
  titleId,
  labels,
  onChange,
}: {
  readonly line: ShownCartLine;
  readonly titleId: string;
  readonly labels: CartLabels;
  readonly onChange: (quantity: number) => void;
}): JSX.Element {
  const id = useId();
  // What is being typed, until the field is left: "1" on the way to "12" is no change.
  const [typed, setTyped] = useState<string | null>(null);
  const { quantity, maxQuantity } = line;
  const commit = () => {
    const next = Number.parseInt(typed ?? '', 10);
    setTyped(null);
    if (!Number.isNaN(next) && next >= 1 && next !== quantity) onChange(next);
  };
  // Each control is named by its own word and the product's title, in any language's order.
  const button = (name: string, label: string, icon: JSX.Element, next: number, off: boolean) => (
    <button
      type="button"
      className="icon-button"
      aria-labelledby={`${id}-${name} ${titleId}`}
      disabled={off}
      onClick={() => {
        setTyped(null);
        onChange(next);
      }}
    >
      <span id={`${id}-${name}`} className="visually-hidden">
        {label}
      </span>
      {icon}
    </button>
  );
  return (
    <div className="quantity__control">
      {button('less', labels.decrease, <MinusIcon />, quantity - 1, quantity <= 1)}
      <span id={`${id}-label`} className="visually-hidden">
        {labels.quantity}
      </span>
      <input
        className="input quantity__input"
        type="number"
        inputMode="numeric"
        min={1}
        aria-labelledby={`${id}-label ${titleId}`}
        value={typed ?? quantity}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
      />
      {button('more', labels.increase, <PlusIcon />, quantity + 1, quantity >= maxQuantity)}
    </div>
  );
}

function Line({
  line,
  labels,
  isFixed,
  onQuantity,
}: {
  readonly line: ShownCartLine;
  readonly labels: CartLabels;
  /** Of an order the store put together: it says how many, and offers no change. */
  readonly isFixed: boolean;
  readonly onQuantity: (quantity: number) => void;
}): JSX.Element {
  const id = useId();
  const titleId = `${id}-title`;
  return (
    <li className="cart-line">
      <div className="cart-line__media media">
        {line.image === null ? null : (
          // The title beside it names the product.
          <img
            src={line.image.url}
            width={line.image.width}
            height={line.image.height}
            alt=""
            loading="lazy"
            decoding="async"
          />
        )}
      </div>
      <div className="cart-line__info">
        <p className="cart-line__title" id={titleId}>
          {line.href === null ? line.title : <a href={line.href}>{line.title}</a>}
        </p>
        {line.variant === null ? null : <p>{line.variant}</p>}
        {line.properties.length === 0 ? null : (
          <ul className="cart-line__properties">
            {line.properties.map(({ name, value }) => (
              <li key={name}>
                {name}: {value}
              </li>
            ))}
          </ul>
        )}
        <Price line={line} labels={labels} />
        {line.problem === null ? null : <p className="cart-line__problem">{line.problem}</p>}
        {isFixed ? (
          <p>
            {labels.quantity}: {line.quantity}
          </p>
        ) : (
          <div className="cart-line__actions">
            <LineQuantity line={line} titleId={titleId} labels={labels} onChange={onQuantity} />
            <button
              type="button"
              className="cart-line__remove"
              aria-labelledby={`${id}-remove ${titleId}`}
              onClick={() => {
                onQuantity(0);
              }}
            >
              <span id={`${id}-remove`}>{labels.remove}</span>
            </button>
          </div>
        )}
      </div>
      <p className="cart-line__total">{line.total}</p>
    </li>
  );
}

function Totals({
  cart,
  labels,
}: {
  readonly cart: ShownCart;
  readonly labels: CartLabels;
}): JSX.Element {
  return (
    <>
      <dl className="cart-totals">
        {cart.discount === null ? null : (
          <>
            <dt>{labels.subtotal}</dt>
            <dd>{cart.subtotal}</dd>
            <dt>{labels.discount}</dt>
            <dd>{cart.discount}</dd>
          </>
        )}
        <dt className="cart-totals__total">{labels.total}</dt>
        <dd className="cart-totals__total">{cart.total}</dd>
      </dl>
      <p className="cart-totals__later">
        {cart.taxesIncluded ? labels.laterWithTax : labels.later}
      </p>
    </>
  );
}

function NoteField({
  note,
  label,
  onSave,
}: {
  readonly note: string;
  readonly label: string;
  readonly onSave: (note: string) => void;
}): JSX.Element {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <textarea
        className="input"
        id={id}
        rows={3}
        maxLength={5_000}
        value={typed ?? note}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={() => {
          if (typed !== null && typed !== note) onSave(typed);
          setTyped(null);
        }}
      />
    </div>
  );
}

/**
 * The codes the shopper entered (DSC-001; P4.5.4), what each does or why it does not apply, and the
 * field for one: a cart takes one at a time, so another replaces it. Why the store refused a code is
 * said beside the field.
 */
function DiscountCodes({
  codes,
  automatic,
  labels,
  showField,
  onRemoved,
}: {
  readonly codes: ShownCart['discountCodes'];
  readonly automatic: ShownCart['automaticDiscounts'];
  readonly labels: CartLabels;
  readonly showField: boolean;
  /** The button pressed goes with its code. */
  readonly onRemoved: () => void;
}): JSX.Element | null {
  const { applyDiscountCode, removeDiscountCode } = useCart();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [refusal, setRefusal] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  if (codes.length === 0 && automatic.length === 0 && !showField) return null;
  const apply = async () => {
    const code = typed.trim();
    if (code === '' || applying) return;
    setApplying(true);
    const { ok, message } = await applyDiscountCode(code);
    setApplying(false);
    setRefusal(ok ? null : (message ?? labels.failed));
    if (ok) setTyped('');
  };
  return (
    <div className="cart-discounts">
      <ul aria-live="polite">
        {automatic.map(({ title, effect }, index) => (
          // Two may have one title; their order is that of the store.
          <li key={`${String(index)}-${title}`}>
            <div>
              <p className="cart-discounts__code">{title}</p>
              <p>{effect}</p>
            </div>
          </li>
        ))}
        {codes.map(({ code, title, effect, problem }) => (
          <li key={code}>
            <div>
              <p>
                <span className="cart-discounts__code" id={`${id}-${code}`}>
                  {code}
                </span>
                {title === null ? null : <> {title}</>}
              </p>
              {effect === null ? null : <p>{effect}</p>}
              {problem === null ? null : <p className="cart-line__problem">{problem}</p>}
            </div>
            <button
              type="button"
              className="cart-line__remove"
              aria-labelledby={`${id}-remove-${code} ${id}-${code}`}
              onClick={() => {
                void removeDiscountCode(code);
                onRemoved();
              }}
            >
              <span id={`${id}-remove-${code}`}>{labels.remove}</span>
            </button>
          </li>
        ))}
      </ul>
      {showField ? (
        <form
          className="field"
          onSubmit={(event) => {
            event.preventDefault();
            void apply();
          }}
        >
          <label className="field__label" htmlFor={id}>
            {labels.discountCode}
          </label>
          <div className="cart-discounts__entry">
            <input
              className="input"
              id={id}
              type="text"
              maxLength={50}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-invalid={refusal !== null}
              aria-describedby={refusal === null ? undefined : `${id}-refusal`}
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
                setRefusal(null);
              }}
            />
            <button type="submit" className="button button--secondary" aria-disabled={applying}>
              {labels.applyCode}
            </button>
          </div>
          {refusal === null ? null : (
            <p className="cart-line__problem" id={`${id}-refusal`} role="alert">
              {refusal}
            </p>
          )}
        </form>
      ) : null}
    </div>
  );
}

/** The cart's lines, notices and totals, with every state it can be in. */
export function CartContents({
  labels,
  showNote,
  showDiscountCode,
  emptyAction,
  checkout,
  footer,
}: {
  readonly labels: CartLabels;
  readonly showNote: boolean;
  /** Whether there is a field for a discount code; one the cart has always shows. */
  readonly showDiscountCode: boolean;
  /** A way on from an empty cart, rendered by the server. */
  readonly emptyAction: ReactNode;
  /** The link to the checkout, rendered by the server; shown while everything can be bought. */
  readonly checkout: ReactNode;
  /** Under it, rendered by the server; the drawer links to the cart's page. */
  readonly footer?: ReactNode;
}): JSX.Element {
  const state = useCart();
  const { cart, status, pending, message, failed, notices } = state;
  const rootRef = useRef<HTMLDivElement>(null);
  if (cart === null) {
    return (
      <div className="cart" aria-busy={status === 'loading'}>
        {status === 'loading' ? (
          <p>{labels.loading}</p>
        ) : (
          <>
            <p role="alert">{labels.unavailable}</p>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                void state.refresh();
              }}
            >
              {labels.retry}
            </button>
          </>
        )}
      </div>
    );
  }
  const refusal = failed ? (message ?? labels.failed) : message;
  return (
    <div className="cart" ref={rootRef} tabIndex={-1} aria-busy={pending}>
      <p className="visually-hidden" role="status">
        {pending ? '' : cart.announcement}
      </p>
      {refusal === null ? null : (
        <p className="notice" role="alert">
          {refusal}
        </p>
      )}
      {notices.length === 0 ? null : (
        <div className="notice cart__notices" role="group" aria-label={labels.changes}>
          <ul>
            {notices.map(({ lineId, text }) => (
              <li key={lineId}>{text}</li>
            ))}
          </ul>
          <button
            type="button"
            className="icon-button"
            aria-label={labels.dismiss}
            onClick={() => {
              state.dismissNotices();
              rootRef.current?.focus();
            }}
          >
            <CloseIcon />
          </button>
        </div>
      )}
      {cart.lines.length === 0 ? (
        <>
          <p>{pending ? labels.loading : labels.empty}</p>
          {emptyAction}
        </>
      ) : (
        <>
          <ul className="cart__lines">
            {cart.lines.map((line) => (
              <Line
                key={line.id}
                line={line}
                labels={labels}
                isFixed={cart.isPrepared}
                onQuantity={(quantity) => {
                  void state.setQuantity(line.id, quantity);
                  // The button pressed goes with its line: focus stays in the cart.
                  if (quantity === 0) rootRef.current?.focus();
                }}
              />
            ))}
          </ul>
          {showNote ? (
            <NoteField
              note={cart.note}
              label={labels.note}
              onSave={(note) => {
                void state.setNote(note);
              }}
            />
          ) : null}
          <DiscountCodes
            codes={cart.discountCodes}
            automatic={cart.automaticDiscounts}
            labels={labels}
            showField={showDiscountCode && !cart.isPrepared}
            onRemoved={() => rootRef.current?.focus()}
          />
          <Totals cart={cart} labels={labels} />
          {cart.checkoutReady ? checkout : null}
          {footer}
        </>
      )}
    </div>
  );
}

/** A click that asks for a new tab or window, or another button's. */
function opensElsewhere(event: MouseEvent): boolean {
  return event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * The header's link to the cart, which opens the cart in a drawer instead: a modal dialog, so the
 * browser keeps focus inside, closes it with Escape and gives focus back. Without JavaScript, and
 * on the cart's own page, the link is a link.
 */
export function CartDrawer({
  link,
  cartPath,
  closeLabel,
  labels,
  emptyAction,
  checkout,
  footer,
}: {
  readonly link: ReactNode;
  readonly cartPath: string;
  readonly closeLabel: string;
  readonly labels: CartLabels;
  readonly emptyAction: ReactNode;
  readonly checkout: ReactNode;
  readonly footer: ReactNode;
}): JSX.Element {
  const { open, onOpen } = useCart();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // The contents exist only while it is open: the page may show the cart itself.
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (window.location.pathname === cartPath) return undefined;
    return onOpen(() => {
      setShown(true);
      if (dialogRef.current?.open === false) dialogRef.current.showModal();
    });
  }, [onOpen, cartPath]);

  const onLinkClick = (event: MouseEvent) => {
    if (opensElsewhere(event) || window.location.pathname === cartPath) return;
    event.preventDefault();
    open();
  };
  const onDialogClick = (event: SyntheticEvent) => {
    // The backdrop belongs to the dialog; what is in it lies on its panel.
    if (event.target === event.currentTarget) dialogRef.current?.close();
  };
  return (
    <>
      {/* The link inside takes the keyboard; its click arrives here. */}
      <span className="cart-link" onClick={onLinkClick}>
        {link}
      </span>
      {/* Escape closes it, as it does every modal dialog. */}
      <dialog
        ref={dialogRef}
        className="cart-drawer"
        aria-labelledby={titleId}
        onClick={onDialogClick}
        onClose={() => {
          setShown(false);
        }}
      >
        <div className="cart-drawer__panel">
          <div className="cart-drawer__header">
            <h2 className="h4" id={titleId}>
              {labels.title}
            </h2>
            <button
              type="button"
              className="icon-button"
              aria-label={closeLabel}
              onClick={() => {
                dialogRef.current?.close();
              }}
            >
              <CloseIcon />
            </button>
          </div>
          {shown ? (
            <CartContents
              labels={labels}
              showNote={false}
              showDiscountCode={false}
              emptyAction={emptyAction}
              checkout={checkout}
              footer={footer}
            />
          ) : null}
        </div>
      </dialog>
    </>
  );
}
