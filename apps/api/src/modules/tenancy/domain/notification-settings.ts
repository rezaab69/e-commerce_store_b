// Settings → Notifications (NTF-001, P6.6.2): who a store's emails come from and how they look.
// Kept as the `notifications` document of `store_settings`, read here with a default for every part
// a store has not set.
import type { Uuid } from '@sb/core';

export interface NotificationDocument {
  /** Empty for the store's own name. */
  readonly senderName: string;
  /** Media of the store; `null` for the logo of its theme. */
  readonly logoId: Uuid | null;
  /** `#rrggbb`, or empty for the accent of the theme. */
  readonly color: string;
  /** Lines under every email; empty for none. */
  readonly footer: string;
}

const COLOR = /^#[0-9a-f]{6}$/i;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The document as stored, with the default for what is missing or malformed. */
export function readNotificationDocument(stored: unknown): NotificationDocument {
  const document: Record<string, unknown> =
    typeof stored === 'object' && stored !== null ? { ...stored } : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const { logoId } = document;
  const color = text(document.color);
  return {
    senderName: text(document.senderName),
    logoId: typeof logoId === 'string' && UUID.test(logoId) ? (logoId as Uuid) : null,
    color: COLOR.test(color) ? color.toLowerCase() : '',
    footer: text(document.footer),
  };
}
