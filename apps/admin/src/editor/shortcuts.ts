// The editor's keys (P5-WP11): which command a key press asks for, and when it belongs to
// something else, such as a field that is typed in. Pressed in the preview, they come over the
// bridge as if they had been pressed here.
import type { PressedKey } from '@sb/contracts/editor-bridge';

export type Command =
  'copy' | 'cut' | 'paste' | 'duplicate' | 'remove' | 'up' | 'down' | 'deselect' | 'help';

type Pressed = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

const WITH_COMMAND: Readonly<Record<string, Command>> = {
  c: 'copy',
  x: 'cut',
  v: 'paste',
  d: 'duplicate',
};
const ALONE: Readonly<Record<string, Command>> = {
  Delete: 'remove',
  Backspace: 'remove',
  Escape: 'deselect',
  '?': 'help',
};

export function commandOf({ key, ctrlKey, metaKey, shiftKey, altKey }: Pressed): Command | null {
  if (ctrlKey || metaKey) {
    if (ctrlKey === metaKey || shiftKey || altKey) return null;
    return WITH_COMMAND[key.toLowerCase()] ?? null;
  }
  if (altKey) return key === 'ArrowUp' ? 'up' : key === 'ArrowDown' ? 'down' : null;
  return ALONE[key] ?? null;
}

/** Inputs without text of their own to undo. */
const NOT_TYPED: ReadonlySet<string> = new Set(['button', 'checkbox', 'color', 'radio', 'range']);

/** Whether the keys belong to what has focus: text undoes its own typing, a dialog is on top. */
export function keepsKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement && !NOT_TYPED.has(target.type)) return true;
  return (
    target.closest(
      'textarea, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
    ) !== null
  );
}

/** Repeats a key of the preview for the editor's own listeners. */
export function repeatKey({ key, command, shift, alt }: PressedKey): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key, ctrlKey: command, shiftKey: shift, altKey: alt }),
  );
}
