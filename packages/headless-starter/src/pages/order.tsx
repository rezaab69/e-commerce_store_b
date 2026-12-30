import { type JSX, useCallback } from 'react';

import { useShop } from '../context.ts';
import { Load } from '../loading.tsx';
import { TEXT } from '../text.ts';
import { Totals } from '../totals.tsx';

/** Whoever has the token sees the order: do not show the address to anybody else. */
export function OrderPage({ token }: { readonly token: string }): JSX.Element {
  const { money, shop } = useShop();
  const load = useCallback(() => shop.order(token), [shop, token]);
  return (
    <Load load={load}>
      {(order) => (
        <>
          <h1>{TEXT.thanks(order.name)}</h1>
          <p>{TEXT.confirmation(order.email)}</p>
          <ul className="lines">
            {order.lines.map((line, index) => (
              // eslint-disable-next-line @eslint-react/no-array-index-key -- the lines of a placed order never change
              <li key={index}>
                <span>
                  {line.quantity} × {line.title}
                </span>
                <span>{money(line.total)}</span>
              </li>
            ))}
          </ul>
          <Totals totals={order.totals} />
        </>
      )}
    </Load>
  );
}
