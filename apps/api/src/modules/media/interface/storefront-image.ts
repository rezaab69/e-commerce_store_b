// An image as the Storefront API shows it (`StorefrontImage`; API design §10.3): its widest version,
// its intrinsic size and the versions of a `srcset`. Shared by every module that answers shoppers
// an image: the storefront's products and the cart's lines.
import type { StorefrontImage } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import type { z } from 'zod';

import type { MediaView } from '../application/views.ts';

/** `null` for a file that is not an image ready to be shown. */
export function storefrontImageOf(media: MediaView | null): z.input<typeof StorefrontImage> | null {
  const sizes = media?.image?.sizes ?? [];
  const widest = sizes.at(-1);
  if (media === null || widest === undefined) return null;
  if (media.width === null || media.height === null) return null;
  return {
    id: encodeTypeId(ID_PREFIXES.media, media.id),
    url: widest.url,
    width: media.width,
    height: media.height,
    alt: media.alt ?? '',
    focalPoint: media.focalPoint,
    sizes: sizes.map(({ width, url }) => ({ width, url })),
    placeholder: media.placeholderColor,
  };
}
