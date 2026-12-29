import type { StorefrontProductList, StorefrontProductSummary } from '@sb/sdk/storefront';
import { type JSX, useCallback, useState } from 'react';

import { useShop } from '../context.ts';
import { Load, messageOf } from '../loading.tsx';
import { Link } from '../navigation.tsx';
import { Picture } from '../picture.tsx';
import { TEXT } from '../text.ts';

export function HomePage(): JSX.Element {
  const { shop } = useShop();
  const load = useCallback(() => shop.products(), [shop]);
  return (
    <>
      <h1>{TEXT.home}</h1>
      <Load load={load}>{(first) => <Products first={first} />}</Load>
    </>
  );
}

function Products({ first }: { readonly first: StorefrontProductList }): JSX.Element {
  const { shop } = useShop();
  const [products, setProducts] = useState(first.data);
  const [next, setNext] = useState(first.page.nextCursor);
  const [problem, setProblem] = useState<string | null>(null);
  if (products.length === 0) return <p>{TEXT.noProducts}</p>;
  const more = async (cursor: string) => {
    try {
      const { data, page } = await shop.products(cursor);
      setProducts([...products, ...data]);
      setNext(page.nextCursor);
      setProblem(null);
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  return (
    <>
      <ul className="grid">
        {products.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </ul>
      {problem === null ? null : <p role="alert">{problem}</p>}
      {next === null ? null : (
        <button type="button" onClick={() => void more(next)}>
          {TEXT.more}
        </button>
      )}
    </>
  );
}

function ProductCard({ product }: { readonly product: StorefrontProductSummary }): JSX.Element {
  const { money } = useShop();
  const price = money(product.price);
  return (
    <li>
      <Link to={`/products/${encodeURIComponent(product.handle)}`}>
        <Picture image={product.featuredImage} sizes="(min-width: 40rem) 18rem, 50vw" />
        <span>{product.title}</span>
      </Link>
      <span>
        {product.available ? (product.priceVaries ? TEXT.from(price) : price) : TEXT.soldOut}
      </span>
    </li>
  );
}
