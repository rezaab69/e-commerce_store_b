'use client';
// Choosing a variant and putting it into the cart. Client components are for interaction only: the
// server makes the prices and the texts, and hands them over.
import { useCart } from '@sb/theme-sdk/client';
import { type JSX, type ReactNode, useState } from 'react';

export interface BuyVariant {
  readonly id: string;
  readonly title: string;
  readonly available: boolean;
  readonly price: ReactNode;
}

export function BuyForm({
  variants,
  labels,
}: {
  readonly variants: readonly BuyVariant[];
  readonly labels: {
    readonly variant: string;
    readonly quantity: string;
    readonly add: string;
    readonly soldOut: string;
    readonly added: string;
    readonly failed: string;
  };
}): JSX.Element | null {
  const { add, open, pending } = useCart();
  const first = variants.find(({ available }) => available) ?? variants[0];
  const [chosen, setChosen] = useState(first?.id);
  const [message, setMessage] = useState('');
  const variant = variants.find(({ id }) => id === chosen) ?? first;
  if (variant === undefined) return null;
  return (
    <form
      className="stack"
      // Works before this script runs, too: the store takes the same fields.
      action="/cart/add"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        const quantity = Number(new FormData(event.currentTarget).get('quantity'));
        void add({ variantId: variant.id, quantity }).then(({ ok, message: refused }) => {
          setMessage(ok ? labels.added : (refused ?? labels.failed));
          if (ok) open();
        });
      }}
    >
      <div aria-live="polite">{variant.price}</div>
      {variants.length > 1 ? (
        <label className="field">
          {labels.variant}
          <select
            className="input"
            name="id"
            value={variant.id}
            onChange={(event) => {
              setChosen(event.currentTarget.value);
            }}
          >
            {variants.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="id" value={variant.id} />
      )}
      <label className="field">
        {labels.quantity}
        <input className="input" type="number" name="quantity" min={1} defaultValue={1} />
      </label>
      <button type="submit" className="button" disabled={!variant.available || pending}>
        {variant.available ? labels.add : labels.soldOut}
      </button>
      <p role="status">{message}</p>
    </form>
  );
}
