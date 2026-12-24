// The preview token (storefront §11): lets its holder see one draft theme of one store, unpublished
// changes included. Signed with keys only the API has, valid for an hour, and bound to the staff
// member it was made for. The editor asks for one with a preview session (P5.1.3); the storefront module
// reads it.
import { typeIdSchema } from '@sb/contracts';
import type { TokenPurpose } from '@sb/contracts/signed-token';
import { z } from 'zod';

const PreviewClaims = z.strictObject({
  storeId: typeIdSchema('store'),
  themeId: typeIdSchema('themeInstance'),
  userId: typeIdSchema('user'),
});

export const PREVIEW_TOKEN: TokenPurpose<z.output<typeof PreviewClaims>> = Object.freeze({
  audience: 'sb-theme-preview',
  claims: PreviewClaims,
  lifetimeSeconds: 3_600,
});
