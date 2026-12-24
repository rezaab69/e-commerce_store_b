// The editor bridge, version 1 (storefront §12.2; P5.1.4): what the admin's visual editor and the
// storefront in its preview frame say to each other with `postMessage`. Both sides check the
// origin of a message and then its shape here; anything else is dropped. A module of its own
// (`@sb/contracts/editor-bridge`), so that the storefront loads nothing else for it.
import { z } from 'zod';

/** A message of another version is not understood, and dropped. */
const EDITOR_BRIDGE_VERSION = 1;
const CHANNEL = 'sb-editor';

const envelope = { channel: z.literal(CHANNEL), version: z.literal(EDITOR_BRIDGE_VERSION) };

/** An address within the store, without the preview token. */
const StorePath = z
  .string()
  .max(4_000)
  .regex(/^\/(?![/\\])/);
const Key = z.string().min(1).max(100);

/** A section or a block on the page. Identifiers are unique only within their template. */
const PreviewTarget = z.strictObject({
  /** The key of the template or section group that holds the section. */
  template: Key,
  sectionId: Key,
  blockId: Key.nullable(),
});
export type PreviewTarget = z.output<typeof PreviewTarget>;

const PreviewMessage = z.discriminatedUnion('type', [
  /** After each load: the handshake. */
  z.strictObject({ ...envelope, type: z.literal('ready'), path: StorePath, template: Key }),
  /** An element was clicked. */
  z.strictObject({ ...envelope, type: z.literal('selected'), target: PreviewTarget }),
  /** The preview shows another page without having loaded anew. */
  z.strictObject({ ...envelope, type: z.literal('navigated'), path: StorePath, template: Key }),
]);

const EditorMessage = z.discriminatedUnion('type', [
  /** Outline an element and scroll it into view; `null` outlines nothing. */
  z.strictObject({ ...envelope, type: z.literal('select'), target: PreviewTarget.nullable() }),
  z.strictObject({ ...envelope, type: z.literal('navigate'), path: StorePath }),
  /** Render the page again from the server, keeping scroll position and selection. */
  z.strictObject({ ...envelope, type: z.literal('refresh') }),
]);

type Without<T> = T extends unknown ? Omit<T, keyof typeof envelope> : never;

/** What the preview tells the editor. */
export type PreviewMessage = Without<z.output<typeof PreviewMessage>>;
/** What the editor tells the preview. */
export type EditorMessage = Without<z.output<typeof EditorMessage>>;

/** A message as `postMessage` carries it. */
export function bridgeMessage(message: PreviewMessage | EditorMessage): object {
  return { channel: CHANNEL, version: EDITOR_BRIDGE_VERSION, ...message };
}

/** A message of the preview, from an origin already checked; `null` for anything else. */
export function readPreviewMessage(data: unknown): PreviewMessage | null {
  return PreviewMessage.safeParse(data).data ?? null;
}

/** A message of the editor, from an origin already checked; `null` for anything else. */
export function readEditorMessage(data: unknown): EditorMessage | null {
  return EditorMessage.safeParse(data).data ?? null;
}
