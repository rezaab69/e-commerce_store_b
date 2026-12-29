import { type JSX, useState } from 'react';

import { useShop } from '../context.ts';
import { messageOf } from '../loading.tsx';
import { Link } from '../navigation.tsx';
import { TEXT } from '../text.ts';
import { Totals } from '../totals.tsx';

export function CartPage(): JSX.Element {
  const { cart, money, setCart, shop } = useShop();
  const [problem, setProblem] = useState<string | null>(null);
  const change = async (lineId: string, quantity: number) => {
    try {
      setCart(await shop.setQuantity(lineId, quantity));
      setProblem(null);
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  if (cart === null || cart.lines.length === 0) {
    return (
      <>
        <h1>{TEXT.cart}</h1>
        <p>{TEXT.empty}</p>
      </>
    );
  }
  return (
    <>
      <h1>{TEXT.cart}</h1>
      <ul className="lines">
        {cart.lines.map((line) => (
          <li key={line.id}>
            <span>
              {line.productTitle}
              {line.options.length === 0 ? null : ` – ${line.variantTitle}`}
            </span>
            <input
              type="number"
              min={1}
              value={line.quantity}
              aria-label={TEXT.quantityOf(line.productTitle)}
              onChange={({ target }) => {
                if (target.valueAsNumber >= 1) void change(line.id, target.valueAsNumber);
              }}
            />
            <span>{money(line.total)}</span>
            <button type="button" onClick={() => void change(line.id, 0)}>
              {TEXT.remove(line.productTitle)}
            </button>
          </li>
        ))}
      </ul>
      {problem === null ? null : <p role="alert">{problem}</p>}
      <Totals totals={cart.totals} />
      {cart.checkoutReady ? <Link to="/checkout">{TEXT.checkout}</Link> : null}
    </>
  );
}
