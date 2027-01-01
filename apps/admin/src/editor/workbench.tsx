// What works on the page from outside the structure pane (P5-WP11): the canvas's handles, the
// shortcuts, the panel for several elements, the section library and saving sections. It has the
// structure's actions of its own, as theirs move focus to a row, and these leave it where it is.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { fragmentOf } from '@sb/theme-sdk/document';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  useToast,
} from '@sb/ui';
import {
  type JSX,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';

import type { AdminApi } from '../api.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import type { EditorClipboard } from './clipboard.ts';
import { chosenOf, type EditorStore } from './document-store.ts';
import { type LibraryPlace, SaveSectionDialog, SectionLibrary } from './section-library.tsx';
import { type Command, commandOf, keepsKeys } from './shortcuts.ts';
import { readTemplate, structureOf } from './structure.ts';
import { type StructureActions, useStructureActions } from './structure-actions.ts';

export interface WorkbenchHandle {
  /** Does something to the page without moving focus. */
  act(run: (actions: StructureActions) => void): void;
  openLibrary(place: LibraryPlace): void;
  /** Asks for a name to keep these sections under. */
  save(targets: readonly PreviewTarget[]): void;
  openHelp(): void;
}

/** What each command says of itself, with the keys as they are written. */
const SHORTCUTS: readonly (readonly [Command | 'undo' | 'redo' | 'choose', string])[] = [
  ['undo', 'Ctrl Z'],
  ['redo', 'Ctrl ⇧ Z'],
  ['copy', 'Ctrl C'],
  ['cut', 'Ctrl X'],
  ['paste', 'Ctrl V'],
  ['duplicate', 'Ctrl D'],
  ['remove', 'Delete'],
  ['up', 'Alt ↑'],
  ['down', 'Alt ↓'],
  ['choose', 'Ctrl / ⇧'],
  ['deselect', 'Esc'],
  ['help', '?'],
];

interface Saving {
  readonly sections: readonly Readonly<Record<string, unknown>>[];
  readonly name: string;
}

export interface WorkbenchProps {
  readonly ref: Ref<WorkbenchHandle>;
  readonly api: AdminApi;
  readonly storeId: string;
  readonly themeSlug: string;
  readonly editor: EditorStore;
  readonly text: ThemeText;
  readonly clipboard: EditorClipboard;
  readonly nextId: () => string;
  readonly select: (target: PreviewTarget | null, others?: readonly PreviewTarget[]) => void;
  readonly editable: boolean;
}

export function Workbench({
  ref,
  api,
  storeId,
  themeSlug,
  editor,
  text,
  clipboard,
  nextId,
  select,
  editable,
}: WorkbenchProps): JSX.Element {
  const t = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const [library, setLibrary] = useState<LibraryPlace | null>(null);
  const [saving, setSaving] = useState<Saving | null>(null);
  const [help, setHelp] = useState(false);
  const actions = useStructureActions({
    ...{ editor, text, clipboard, nextId, select },
    focus: () => undefined,
  });

  useImperativeHandle(ref, () => ({
    act(run) {
      if (editable) run(actions);
    },
    openLibrary: setLibrary,
    save(targets) {
      const [first] = targets;
      const document = editor.getState().parts[first?.template ?? '']?.document;
      const template = readTemplate(document);
      const fragment = template === null ? null : fragmentOf(template, targets);
      if (first === undefined || fragment?.kind !== 'sections') return;
      const name = structureOf(first.template, document, text)?.find(
        ({ target }) => target.sectionId === first.sectionId,
      )?.name;
      setSaving({ sections: fragment.items.map((item) => ({ ...item })), name: name ?? '' });
    },
    openHelp() {
      setHelp(true);
    },
  }));

  const obey = (command: Command) => {
    const state = editor.getState();
    const chosen = chosenOf(state);
    switch (command) {
      case 'copy':
        actions.copy(chosen);
        break;
      case 'cut':
        actions.cut(chosen);
        break;
      case 'paste':
        actions.paste(state.selection, state.page.template);
        break;
      case 'duplicate':
        actions.duplicateAll(chosen);
        break;
      case 'remove':
        if (actions.removeAll(chosen)) toast({ title: t('removedToast') });
        break;
      case 'up':
        actions.stepAll(chosen, -1);
        break;
      case 'down':
        actions.stepAll(chosen, 1);
        break;
      case 'deselect':
        select(null);
        break;
      case 'help':
        setHelp(true);
        break;
    }
  };
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || keepsKeys(event.target)) return;
    const { target } = event;
    // A key in the inspector or on a button of the header is meant for what is there.
    if (target instanceof Element && target.closest('[data-own-keys]') !== null) return;
    const command = commandOf(event);
    if (command === null) return;
    const looks = command === 'deselect' || command === 'help';
    if (!looks && !editable) return;
    // Text that is marked is copied as anywhere.
    if (command === 'copy' && window.getSelection()?.isCollapsed === false) return;
    if (command !== 'paste' && !looks && editor.getState().selection === null) return;
    event.preventDefault();
    obey(command);
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      press(event);
    };
    window.addEventListener('keydown', listen);
    return () => {
      window.removeEventListener('keydown', listen);
    };
  }, []);

  return (
    <>
      <p role="status" className="sr-only">
        {actions.announcement}
      </p>
      {library === null ? null : (
        <SectionLibrary
          {...{ api, storeId, text, actions }}
          document={editor.getState().parts[library.template]?.document}
          place={library}
          onClose={() => {
            setLibrary(null);
          }}
        />
      )}
      {saving === null ? null : (
        <SaveSectionDialog
          {...{ api, storeId, themeSlug }}
          sections={saving.sections}
          suggested={saving.name}
          onClose={() => {
            setSaving(null);
          }}
        />
      )}
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent closeLabel={tDialog('close')}>
          <DialogHeader>
            <DialogTitle>{t('shortcuts.title')}</DialogTitle>
            <DialogDescription>{t('shortcuts.description')}</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
            {SHORTCUTS.map(([command, keys]) => (
              <div key={command} className="contents">
                <dt>{t(`shortcuts.${command}`)}</dt>
                <dd>
                  <kbd
                    dir="ltr"
                    className="rounded-sm border border-border bg-surface-sunken px-1.5 py-0.5 font-sans text-xs"
                  >
                    {keys}
                  </kbd>
                </dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}
