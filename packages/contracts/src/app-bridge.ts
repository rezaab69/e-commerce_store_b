// The messages between the admin and an app's page in its frame (P8.3.3; ADR-027). Neither side
// trusts the other: each checks the window and the origin a message comes from, and what is in it.
// The page has nothing of the admin; what it may ask for is here.
import { z } from 'zod';

export const APP_BRIDGE_VERSION = 1;

const RequestId = z.string().min(1).max(64);

/** A place in the store's admin, such as `/products`; never another address. */
const AdminPath = z
  .string()
  .max(500)
  .regex(/^\/(?!\/)[A-Za-z0-9/_\-?=&%.,:]*$/)
  .refine((path) => !path.split(/[?/]/).includes('..'));

/** From the page to the admin. */
export const AppMessage = z.discriminatedUnion('type', [
  z.strictObject({ sb: z.literal(1), type: z.literal('ready') }),
  z.strictObject({ sb: z.literal(1), type: z.literal('session-token'), id: RequestId }),
  z.strictObject({ sb: z.literal(1), type: z.literal('title'), title: z.string().max(100) }),
  z.strictObject({
    sb: z.literal(1),
    type: z.literal('toast'),
    tone: z.enum(['success', 'error']),
    text: z.string().min(1).max(200),
  }),
  z.strictObject({ sb: z.literal(1), type: z.literal('navigate'), path: AdminPath }),
]);

export type AppMessage = z.output<typeof AppMessage>;

/** From the admin to the page. */
export const AdminMessage = z.discriminatedUnion('type', [
  z.strictObject({
    sb: z.literal(1),
    type: z.literal('init'),
    storeId: z.string(),
    locale: z.string(),
    direction: z.enum(['ltr', 'rtl']),
  }),
  z.strictObject({
    sb: z.literal(1),
    type: z.literal('session-token'),
    id: RequestId,
    token: z.string(),
    expiresAt: z.string(),
  }),
  z.strictObject({ sb: z.literal(1), type: z.literal('refused'), id: RequestId }),
]);

export type AdminMessage = z.output<typeof AdminMessage>;
