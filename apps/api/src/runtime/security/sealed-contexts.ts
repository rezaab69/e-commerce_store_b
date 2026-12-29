// What each sealed secret is bound to (`SecretBox`): its table and its row. In one place, because the
// rotation of keys opens and seals all of them again (`system/key-rotation.ts`). A text here can
// never change: what was sealed with it would not open any more.

export const paymentCredentialsContext = (storeId: string, methodId: string): string =>
  `payment_provider_configs/${storeId}/${methodId}`;

export const authenticatorSecretContext = (userId: string): string => `user_mfa:${userId}`;

export const senderKeyContext = (storeId: string, senderId: string): string =>
  `sender_domains/${storeId}/${senderId}`;

export const appSecretContext = (appId: string): string => `apps/${appId}`;

export const webhookSecretContext = (storeId: string, webhookId: string): string =>
  `webhooks/${storeId}/${webhookId}`;
