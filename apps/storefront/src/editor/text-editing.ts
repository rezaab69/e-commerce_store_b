// Editing a text where it stands in the preview (P5-WP11): the element the theme marked takes the
// keys, and what is typed is told to the editor, which stores it. Only text: pasted formatting
// is dropped, and a break is a line break of the text.
import type { EditorMessage, PreviewTarget } from '@sb/contracts/editor-bridge';

export type EditRequest = Extract<EditorMessage, { readonly type: 'edit' }>;

export interface TextEditing {
  readonly target: PreviewTarget;
  readonly setting: string;
  readonly element: HTMLElement;
  /** Ends it, keeping what was typed. */
  finish(): void;
}

/** The text of an edited element, where browsers put a `<br>` for a line. */
export function textOf(node: Node): string {
  return [...node.childNodes]
    .map((child) => {
      if (child.nodeType === 3) return child.nodeValue ?? '';
      return child.nodeName === 'BR' ? '\n' : textOf(child);
    })
    .join('');
}

export function startTextEditing(
  element: HTMLElement,
  { target, setting, value, multiline, maxLength }: EditRequest,
  onText: (value: string, done: boolean) => void,
): TextEditing {
  const { ownerDocument: document } = element;
  const view = document.defaultView;
  const before = element.getAttribute('style');
  const stopping = new AbortController();
  const { signal } = stopping;
  let current = value;

  const write = (text: string) => {
    element.replaceChildren(document.createTextNode(text));
  };
  const place = (whole: boolean) => {
    const selection = document.getSelection();
    selection?.selectAllChildren(element);
    if (!whole) selection?.collapseToEnd();
  };
  const end = (text: string) => {
    if (signal.aborted) return;
    stopping.abort();
    element.removeAttribute('contenteditable');
    if (before === null) element.removeAttribute('style');
    else element.setAttribute('style', before);
    onText(text, true);
  };

  write(value);
  element.setAttribute('contenteditable', 'plaintext-only');
  // Firefox before 136 has no `plaintext-only`.
  if (element.contentEditable !== 'plaintext-only') element.setAttribute('contenteditable', 'true');
  Object.assign(element.style, { whiteSpace: 'pre-wrap', outline: 'none', cursor: 'text' });
  element.focus({ preventScroll: true });
  place(true);

  element.addEventListener(
    'input',
    () => {
      // A last break only makes room for the next line.
      let text = textOf(element).replace(/\n$/, '');
      if (!multiline) text = text.replaceAll(/\s*\n\s*/g, ' ');
      if (maxLength !== null && text.length > maxLength) {
        text = text.slice(0, maxLength);
        write(text);
        place(false);
      }
      current = text;
      onText(text, false);
    },
    { signal },
  );
  element.addEventListener(
    'keydown',
    (event) => {
      // An input method uses these keys itself.
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        end(value);
      } else if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        end(current);
      }
      // The theme's own keys have no part in it.
      event.stopPropagation();
    },
    { signal },
  );
  element.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      const pasted = event.clipboardData?.getData('text/plain') ?? '';
      const range = document.getSelection()?.getRangeAt(0);
      if (range === undefined) return;
      range.deleteContents();
      range.insertNode(document.createTextNode(pasted));
      range.collapse(false);
      if (view !== null) element.dispatchEvent(new view.Event('input'));
    },
    { signal },
  );
  element.addEventListener(
    'blur',
    () => {
      end(current);
    },
    { signal },
  );
  return {
    target,
    setting,
    element,
    finish() {
      end(current);
    },
  };
}
