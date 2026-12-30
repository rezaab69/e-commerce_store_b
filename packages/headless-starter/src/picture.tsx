import type { StorefrontImage } from '@sb/sdk/storefront';
import type { JSX } from 'react';

export function Picture({
  image,
  sizes,
}: {
  readonly image: StorefrontImage | null;
  readonly sizes: string;
}): JSX.Element | null {
  if (image === null) return null;
  return (
    <img
      src={image.url}
      srcSet={image.sizes.map(({ url, width }) => `${url} ${String(width)}w`).join(', ')}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={image.alt}
      loading="lazy"
      style={image.placeholder === null ? undefined : { background: image.placeholder }}
    />
  );
}
