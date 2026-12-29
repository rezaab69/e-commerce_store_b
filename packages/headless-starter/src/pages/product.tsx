import type { StorefrontProduct } from '@sb/sdk/storefront';
import { type JSX, useCallback, useState } from 'react';

import { useShop } from '../context.ts';
import { Load, messageOf } from '../loading.tsx';
import { Picture } from '../picture.tsx';
import { TEXT } from '../text.ts';

export function ProductPage({ handle }: { readonly handle: string }): JSX.Element {
  const { shop } = useShop();
  const load = useCallback(() => shop.product(handle), [handle, shop]);
  return <Load load={load}>{(product) => <Product key={product.id} product={product} />}</Load>;
}

function Product({ product }: { readonly product: StorefrontProduct }): JSX.Element {
  const { money, setCart, shop } = useShop();
  const { variants } = product;
  const first = variants.find(({ available }) => available) ?? variants[0];
  const [chosen, setChosen] = useState(first?.id);
  const [said, setSaid] = useState<{ readonly text: string; readonly failed: boolean } | null>(
    null,
  );
  const [isAdding, setIsAdding] = useState(false);
  const variant = variants.find(({ id }) => id === chosen);
  const image = product.images.find(({ id }) => id === variant?.imageId) ?? product.featuredImage;
  const add = async (variantId: string) => {
    setIsAdding(true);
    try {
      setCart(await shop.add(variantId));
      setSaid({ text: TEXT.added, failed: false });
    } catch (error) {
      setSaid({ text: messageOf(error), failed: true });
    } finally {
      setIsAdding(false);
    }
  };
  return (
    <article className="columns">
      <Picture image={image} sizes="(min-width: 40rem) 30rem, 100vw" />
      <div className="stack">
        <h1>{product.title}</h1>
        {variant === undefined ? null : <p>{money(variant.price)}</p>}
        {variants.length < 2 ? null : (
          <label>
            {TEXT.variant}
            <select
              value={chosen}
              onChange={({ target }) => {
                setChosen(target.value);
              }}
            >
              {variants.map(({ available, id, title }) => (
                <option key={id} value={id} disabled={!available}>
                  {available ? title : `${title} – ${TEXT.soldOut}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          disabled={variant?.available !== true || isAdding}
          onClick={() => {
            if (variant !== undefined) void add(variant.id);
          }}
        >
          {variant?.available === true ? TEXT.add : TEXT.soldOut}
        </button>
        <p role={said?.failed === true ? 'alert' : 'status'}>{said?.text}</p>
        <div
          // eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml -- the merchant's own words, which the API answers sanitized: no scripts, no handlers
          dangerouslySetInnerHTML={{ __html: product.descriptionHtml }}
        />
      </div>
    </article>
  );
}
