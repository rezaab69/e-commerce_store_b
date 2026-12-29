'use client';
// The shopper's cart. The store answers it in the shopper's language with its prices formatted, so
// this component only shows it and asks for changes.
import { useCart } from '@sb/theme-sdk/client';
import type { JSX, ReactNode } from 'react';

/** The number of units, beside the link to the cart. */
export function CartCount(): JSX.Element | null {
  const { cart } = useCart();
  return cart === null || cart.itemCount === 0 ? null : <span>({cart.itemCount})</span>;
}

export function CartLines({
  labels,
  checkout,
}: {
  readonly labels: {
    readonly loading: string;
    readonly unavailable: string;
    readonly empty: string;
    readonly quantity: string;
    readonly remove: string;
    readonly total: string;
  };
  readonly checkout: ReactNode;
}): JSX.Element {
  const { cart, status, message, setQuantity, remove } = useCart();
  if (cart === null) {
    return <p role="status">{status === 'unavailable' ? labels.unavailable : labels.loading}</p>;
  }
  if (cart.lines.length === 0) return <p role="status">{labels.empty}</p>;
  return (
    <div className="stack cart">
      <p role="status">{message}</p>
      <ul className="cart__lines">
        {cart.lines.map((line) => (
          <li key={line.id} className="cart__line">
            {line.image === null ? null : (
              <img src={line.image.url} alt={line.image.alt} width={80} height={80} />
            )}
            <div className="stack">
              <h2>{line.href === null ? line.title : <a href={line.href}>{line.title}</a>}</h2>
              {line.variant === null ? null : <p>{line.variant}</p>}
              {line.problem === null ? null : <p>{line.problem}</p>}
              <label className="field">
                {labels.quantity}
                <input
                  className="input"
                  type="number"
                  min={0}
                  value={line.quantity}
                  onChange={(event) => {
                    void setQuantity(line.id, event.currentTarget.valueAsNumber || 0);
                  }}
                />
              </label>
              <button
                type="button"
                className="button button--quiet"
                aria-label={`${labels.remove}: ${line.title}`}
                onClick={() => {
                  void remove(line.id);
                }}
              >
                {labels.remove}
              </button>
            </div>
            <p>{line.total}</p>
          </li>
        ))}
      </ul>
      <p>
        {labels.total} <strong>{cart.total}</strong>
      </p>
      {checkout}
    </div>
  );
}
