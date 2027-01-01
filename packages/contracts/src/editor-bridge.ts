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

/** The longest text an instant change carries: a rich text of the longest a theme may allow. */
const VALUE_MAX = 60_000;
/** The most elements that one message names. */
const TARGETS_MAX = 100;

const Coordinate = z.number().min(-1_000_000).max(1_000_000);

/** Where an element is on the screen of the preview, in CSS pixels of the page. */
const Geometry = z.strictObject({
  target: PreviewTarget,
  x: Coordinate,
  y: Coordinate,
  width: Coordinate,
  height: Coordinate,
  /** How wide the content of its parent is, which its width in percent is of. */
  around: Coordinate,
  /** Whether lines run to the left there. */
  rtl: z.boolean(),
  /** The settings that the theme marked in it, which can have a look of their own. */
  marked: z.array(Key).max(TARGETS_MAX),
});
export type Geometry = z.output<typeof Geometry>;

/** Between which elements something that is dragged would go. */
const DropPlace = z.strictObject({
  template: Key,
  /** The section it is beside or, for a block, goes into; `null` in a template without any. */
  sectionId: Key.nullable(),
  /** For a block, the one it goes beside; `null` in a section without any. */
  blockId: Key.nullable(),
  edge: z.enum(['before', 'after']),
});
export type DropPlace = z.output<typeof DropPlace>;

/** A shortcut of the editor, pressed while the preview had the keys. */
const PressedKey = z.strictObject({
  key: z.string().min(1).max(20),
  /** Ctrl, or ⌘. */
  command: z.boolean(),
  shift: z.boolean(),
  alt: z.boolean(),
});
export type PressedKey = z.output<typeof PressedKey>;

const PreviewMessage = z.discriminatedUnion('type', [
  /** After each load: the handshake. */
  z.strictObject({ ...envelope, type: z.literal('ready'), path: StorePath, template: Key }),
  /** An element was clicked: with Ctrl, ⌘ or Shift, to be chosen beside the others. */
  z.strictObject({
    ...envelope,
    type: z.literal('selected'),
    target: PreviewTarget,
    additive: z.literal(true).optional(),
  }),
  /** Where the selected element is, whenever that changes; `null` when it is not on the page. */
  z.strictObject({ ...envelope, type: z.literal('geometry'), geometry: Geometry.nullable() }),
  /** Text the theme marked was double-clicked, to be edited in place. */
  z.strictObject({
    ...envelope,
    type: z.literal('edit-asked'),
    target: PreviewTarget,
    setting: Key,
  }),
  /** The text as it is now, while it is edited in place and, with `done`, at the end. */
  z.strictObject({
    ...envelope,
    type: z.literal('edited'),
    target: PreviewTarget,
    setting: Key,
    value: z.string().max(VALUE_MAX),
    done: z.boolean(),
  }),
  /** Where what is dragged over the page would go; `null` for nowhere. */
  z.strictObject({ ...envelope, type: z.literal('drop-place'), place: DropPlace.nullable() }),
  z.strictObject({ ...envelope, type: z.literal('key'), pressed: PressedKey }),
  /** The preview shows another page without having loaded anew. */
  z.strictObject({ ...envelope, type: z.literal('navigated'), path: StorePath, template: Key }),
  /** The sections of the page that could not be shown; sent when they change, empty once none. */
  z.strictObject({
    ...envelope,
    type: z.literal('section-error'),
    targets: z.array(PreviewTarget).max(TARGETS_MAX),
  }),
]);

const EditorMessage = z.discriminatedUnion('type', [
  /** Outline an element and scroll it into view; `null` outlines nothing. */
  z.strictObject({
    ...envelope,
    type: z.literal('select'),
    target: PreviewTarget.nullable(),
    /** What is chosen beside it. */
    others: z.array(PreviewTarget).max(TARGETS_MAX).optional(),
  }),
  z.strictObject({ ...envelope, type: z.literal('navigate'), path: StorePath }),
  /** Render the page again from the server, keeping scroll position and selection. */
  z.strictObject({ ...envelope, type: z.literal('refresh') }),
  /** Show a setting's new value where the theme marked it, ahead of the server (storefront §12.3). */
  z.strictObject({
    ...envelope,
    type: z.literal('patch'),
    target: PreviewTarget,
    setting: Key,
    /** `html` for rich text, which the preview reduces to formatting before it shows it. */
    format: z.enum(['text', 'html']),
    /** Empty for a setting that was cleared. */
    value: z.string().max(VALUE_MAX),
  }),
  /** Show the own style of an element (ADR-031), ahead of the server; `null` for none. */
  z.strictObject({
    ...envelope,
    type: z.literal('style'),
    target: PreviewTarget,
    style: z.record(z.string(), z.unknown()).nullable(),
  }),
  /** Let an element enter the page again, as its animation says. */
  z.strictObject({ ...envelope, type: z.literal('replay'), target: PreviewTarget }),
  /** Edit a text where it stands: the answer to `edit-asked`. */
  z.strictObject({
    ...envelope,
    type: z.literal('edit'),
    target: PreviewTarget,
    setting: Key,
    value: z.string().max(VALUE_MAX),
    multiline: z.boolean(),
    maxLength: z.int().positive().nullable(),
  }),
  /** Something is dragged over the page, at a point of its screen. */
  z.strictObject({
    ...envelope,
    type: z.literal('drag-over'),
    x: Coordinate,
    y: Coordinate,
    /** The templates and groups a section may go in, or the sections a block may. */
    into: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('section'), templates: z.array(Key).max(10) }),
      z.strictObject({
        kind: z.literal('block'),
        sections: z.array(PreviewTarget).max(TARGETS_MAX),
      }),
    ]),
  }),
  z.strictObject({ ...envelope, type: z.literal('drag-end') }),
  /** Show new values of the theme's settings that its styles read. */
  z.strictObject({
    ...envelope,
    type: z.literal('set-theme-vars'),
    settings: z.record(Key, z.union([z.string().max(200), z.number(), z.boolean(), z.null()])),
  }),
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
