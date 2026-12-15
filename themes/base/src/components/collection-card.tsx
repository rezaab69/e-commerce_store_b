// A collection as lists show it: its image and its title, the link.
import { Image, Link, type StorefrontCollection } from '@sb/theme-sdk';
import type { JSX } from 'react';

export function CollectionGrid({
  collections,
  columns,
}: {
  readonly collections: readonly StorefrontCollection[];
  readonly columns: string;
}): JSX.Element {
  const sizes = `(min-width: 48em) calc(100vw / ${columns}), 50vw`;
  return (
    <ul className="grid" data-columns={columns}>
      {collections.map((collection) => (
        <li key={collection.id}>
          <article className="card">
            <div className="media">
              <Image image={collection.image} sizes={sizes} />
            </div>
            <h3 className="card__title">
              <Link
                to={`/collections/${encodeURIComponent(collection.handle)}`}
                className="card__link"
              >
                {collection.title}
              </Link>
            </h3>
          </article>
        </li>
      ))}
    </ul>
  );
}
