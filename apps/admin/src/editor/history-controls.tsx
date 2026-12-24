// Undo and redo (P5.4.1), by button and by key, and whether everything is saved. Each is rendered
// only when what it says changes, not for every letter typed.
import { Button } from '@sb/ui';
import { CheckIcon, Redo2Icon, Undo2Icon } from 'lucide-react';
import { type JSX, useEffect, useEffectEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import { type EditorStore, isDirty } from './document-store.ts';

type Step = 'undo' | 'redo';

/** The step a key press asks for: Ctrl or ⌘ with Z, with Shift to redo, or with Y. */
function stepOf({
  key,
  ctrlKey,
  metaKey,
  shiftKey,
  altKey,
}: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): Step | null {
  if (ctrlKey === metaKey || altKey) return null;
  const pressed = key.toLowerCase();
  if (pressed === 'z') return shiftKey ? 'redo' : 'undo';
  return pressed === 'y' && !shiftKey ? 'redo' : null;
}

/** Inputs without text of their own to undo. */
const NOT_TYPED: ReadonlySet<string> = new Set(['button', 'checkbox', 'color', 'radio', 'range']);

/** Whether the keys belong to what has focus: text undoes its own typing, a dialog is on top. */
function keepsKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement && !NOT_TYPED.has(target.type)) return true;
  return (
    target.closest(
      'textarea, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"]',
    ) !== null
  );
}

export function HistoryControls({
  editor,
  onStep,
}: {
  readonly editor: EditorStore;
  /** A change of `part` was undone or made again. */
  readonly onStep: (part: string) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const canUndo = useStore(editor, ({ done }) => done.length > 0);
  const canRedo = useStore(editor, ({ undone }) => undone.length > 0);
  // Counted, so that the same step twice is announced twice.
  const [last, setLast] = useState<{ readonly step: Step; readonly count: number } | null>(null);
  const take = (step: Step) => {
    const part = editor.getState()[step]();
    if (part === null) return;
    setLast((before) => ({ step, count: (before?.count ?? 0) + 1 }));
    onStep(part);
  };
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const step = stepOf(event);
    if (step === null || event.defaultPrevented || keepsKeys(event.target)) return;
    event.preventDefault();
    take(step);
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      onKey(event);
    };
    window.addEventListener('keydown', listen);
    return () => {
      window.removeEventListener('keydown', listen);
    };
  }, []);
  return (
    <div className="flex gap-1">
      {/* `aria-disabled`, not `disabled`: focus stays on the button after the last step. */}
      <StepButton
        label={t('undo')}
        keys="Control+Z Meta+Z"
        available={canUndo}
        onStep={() => {
          take('undo');
        }}
      >
        <Undo2Icon aria-hidden className="rtl:-scale-x-100" />
      </StepButton>
      <StepButton
        label={t('redo')}
        keys="Control+Shift+Z Meta+Shift+Z Control+Y"
        available={canRedo}
        onStep={() => {
          take('redo');
        }}
      >
        <Redo2Icon aria-hidden className="rtl:-scale-x-100" />
      </StepButton>
      <span role="status" className="sr-only">
        {last === null ? null : (
          <span key={last.count}>{t(last.step === 'undo' ? 'undone' : 'redone')}</span>
        )}
      </span>
    </div>
  );
}

function StepButton({
  label,
  keys,
  available,
  onStep,
  children,
}: {
  readonly label: string;
  readonly keys: string;
  readonly available: boolean;
  readonly onStep: () => void;
  readonly children: JSX.Element;
}): JSX.Element {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      aria-keyshortcuts={keys}
      aria-disabled={!available}
      className="aria-disabled:opacity-50"
      onClick={onStep}
    >
      {children}
    </Button>
  );
}

export function SaveStatus({
  editor,
  failed,
}: {
  readonly editor: EditorStore;
  /** Whether something could not be saved, which the structure pane explains. */
  readonly failed: boolean;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const dirty = useStore(editor, isDirty);
  return (
    <p
      data-saved={!dirty}
      className={`flex items-center gap-1 text-sm ${failed ? 'text-danger' : 'text-fg-muted'}`}
    >
      {failed || dirty ? null : <CheckIcon aria-hidden className="size-4" />}
      {t(failed ? 'unsaved' : dirty ? 'saving' : 'saved')}
    </p>
  );
}
