// The rich-text editor of descriptions (UX §9 composites) on Tiptap: the formatting the API keeps
// after sanitizing (security §6.1), and nothing it would drop. Its toolbar is one tab stop; the
// editing area is a labelled multi-line text box. It is exported from `@sb/ui/rich-text`, so that
// only the screens that edit rich text load it.
import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import {
  BoldIcon,
  Heading2Icon,
  Heading3Icon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListOrderedIcon,
  Redo2Icon,
  Undo2Icon,
  UnlinkIcon,
} from 'lucide-react';
import { type JSX, type KeyboardEvent, type ReactNode, useEffect, useId, useState } from 'react';

import { cn } from '../cn.ts';
import { Button } from './button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog.tsx';
import { Input, Label } from './input.tsx';

export interface RichTextLabels {
  readonly toolbar: string;
  readonly bold: string;
  readonly italic: string;
  readonly heading2: string;
  readonly heading3: string;
  readonly bulletList: string;
  readonly orderedList: string;
  readonly link: string;
  readonly unlink: string;
  readonly undo: string;
  readonly redo: string;
  readonly linkTitle: string;
  readonly linkDescription: string;
  readonly linkAddress: string;
  readonly linkApply: string;
  readonly linkCancel: string;
  readonly linkInvalid: string;
}

export interface RichTextEditorProps {
  /** HTML; an empty document is `''`. */
  readonly value: string;
  readonly onChange: (html: string) => void;
  readonly onBlur?: () => void;
  readonly label: string;
  readonly labels: RichTextLabels;
  readonly id?: string;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly describedBy?: string;
  readonly className?: string;
}

/** Addresses the API keeps in links: web, mail and telephone, or within the store. */
const LINK_ADDRESS = /^(?:(?:https?|mailto|tel):\S+|[/#?]\S*)$/iu;

/** The empty paragraph that ends a document after a list or heading, so typing can go on below. */
const TRAILING_PARAGRAPH = '<p></p>';

/** The document's HTML without a trailing empty paragraph: an empty document is `''`. */
function htmlOf(editor: Editor): string {
  const html = editor.getHTML();
  return html.endsWith(TRAILING_PARAGRAPH) ? html.slice(0, -TRAILING_PARAGRAPH.length) : html;
}

export function RichTextEditor({
  value,
  onChange,
  onBlur,
  label,
  labels,
  id,
  disabled = false,
  invalid = false,
  describedBy,
  className,
}: RichTextEditorProps): JSX.Element {
  const labelId = useId();
  const [linking, setLinking] = useState(false);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        codeBlock: false,
        code: false,
        horizontalRule: false,
        underline: false,
        strike: false,
        blockquote: false,
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: 'https',
          HTMLAttributes: { target: null, rel: null },
        },
      }),
    ],
    content: value,
    editable: !disabled,
    editorProps: {
      attributes: {
        role: 'textbox',
        // In the direction of what is written, which may not be that of the admin.
        dir: 'auto',
        'aria-multiline': 'true',
        'aria-labelledby': labelId,
        ...(id === undefined ? {} : { id }),
        ...(describedBy === undefined ? {} : { 'aria-describedby': describedBy }),
        ...(invalid ? { 'aria-invalid': 'true' } : {}),
        class:
          'rich-text min-h-40 px-3 py-2 text-sm focus-visible:outline-none [&_a]:underline [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:ps-6 [&_p]:my-2 [&_ul]:list-disc [&_ul]:ps-6',
      },
    },
    onUpdate: ({ editor: changed }) => {
      onChange(htmlOf(changed));
    },
    onBlur: () => onBlur?.(),
  });

  // A value set from outside, as when the form is reset, replaces the document.
  useEffect(() => {
    if (value !== htmlOf(editor)) editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <span id={labelId} className="text-sm font-medium text-fg">
        {label}
      </span>
      <div
        className={cn(
          'rounded-md border border-border-strong bg-surface focus-within:outline-2 focus-within:outline-focus',
          invalid && 'border-danger',
          disabled && 'opacity-50',
        )}
      >
        <Toolbar
          editor={editor}
          labels={labels}
          disabled={disabled}
          onLink={() => {
            setLinking(true);
          }}
        />
        <EditorContent editor={editor} />
      </div>
      <LinkDialog
        open={linking}
        labels={labels}
        initial={String(editor.getAttributes('link').href ?? '')}
        onClose={() => {
          setLinking(false);
          editor.commands.focus();
        }}
        onApply={(href) => {
          setLinking(false);
          editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
        }}
      />
    </div>
  );
}

interface ToolbarState {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly heading2: boolean;
  readonly heading3: boolean;
  readonly bulletList: boolean;
  readonly orderedList: boolean;
  readonly link: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

/**
 * The formatting buttons: one tab stop, moved through with the arrow keys (a roving tab index),
 * each pressed while its formatting applies to the selection.
 */
function Toolbar({
  editor,
  labels,
  disabled,
  onLink,
}: {
  readonly editor: Editor;
  readonly labels: RichTextLabels;
  readonly disabled: boolean;
  readonly onLink: () => void;
}): JSX.Element {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }): ToolbarState => ({
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      heading2: current.isActive('heading', { level: 2 }),
      heading3: current.isActive('heading', { level: 3 }),
      bulletList: current.isActive('bulletList'),
      orderedList: current.isActive('orderedList'),
      link: current.isActive('link'),
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  });
  const [focused, setFocused] = useState(0);
  const chain = () => editor.chain().focus();
  const buttons: readonly {
    readonly label: string;
    readonly icon: ReactNode;
    readonly pressed?: boolean;
    readonly enabled?: boolean;
    readonly run: () => void;
  }[] = [
    {
      label: labels.bold,
      icon: <BoldIcon />,
      pressed: state.bold,
      run: () => chain().toggleBold().run(),
    },
    {
      label: labels.italic,
      icon: <ItalicIcon />,
      pressed: state.italic,
      run: () => chain().toggleItalic().run(),
    },
    {
      label: labels.heading2,
      icon: <Heading2Icon />,
      pressed: state.heading2,
      run: () => chain().toggleHeading({ level: 2 }).run(),
    },
    {
      label: labels.heading3,
      icon: <Heading3Icon />,
      pressed: state.heading3,
      run: () => chain().toggleHeading({ level: 3 }).run(),
    },
    {
      label: labels.bulletList,
      icon: <ListIcon />,
      pressed: state.bulletList,
      run: () => chain().toggleBulletList().run(),
    },
    {
      label: labels.orderedList,
      icon: <ListOrderedIcon />,
      pressed: state.orderedList,
      run: () => chain().toggleOrderedList().run(),
    },
    { label: labels.link, icon: <LinkIcon />, pressed: state.link, run: onLink },
    {
      label: labels.unlink,
      icon: <UnlinkIcon />,
      enabled: state.link,
      run: () => chain().extendMarkRange('link').unsetLink().run(),
    },
    {
      label: labels.undo,
      icon: <Undo2Icon className="rtl:-scale-x-100" />,
      enabled: state.canUndo,
      run: () => chain().undo().run(),
    },
    {
      label: labels.redo,
      icon: <Redo2Icon className="rtl:-scale-x-100" />,
      enabled: state.canRedo,
      run: () => chain().redo().run(),
    },
  ];

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    if (!(event.key in steps) && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    // Disabled buttons cannot take focus, so the keys pass over them.
    const enabled = [...event.currentTarget.querySelectorAll('button')].filter(
      (button) => !button.disabled,
    );
    if (enabled.length === 0) return;
    const current = enabled.findIndex((button) => button === document.activeElement);
    // In right-to-left text, the arrow keys follow the reading direction.
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const step = (steps[event.key] ?? 0) * (rtl ? -1 : 1);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? enabled.length - 1
          : (Math.max(current, 0) + step + enabled.length) % enabled.length;
    enabled[next]?.focus();
  };

  return (
    <div
      role="toolbar"
      aria-label={labels.toolbar}
      className="flex flex-wrap gap-0.5 border-b border-border p-1"
      onKeyDown={move}
    >
      {buttons.map((button, index) => (
        <Button
          key={button.label}
          type="button"
          variant="ghost"
          size="icon"
          title={button.label}
          aria-label={button.label}
          aria-pressed={button.pressed}
          tabIndex={index === focused ? 0 : -1}
          disabled={disabled || button.enabled === false}
          className="aria-pressed:bg-surface-sunken"
          onFocus={() => {
            setFocused(index);
          }}
          onMouseDown={(event) => {
            // Keeps the selection in the editor.
            event.preventDefault();
          }}
          onClick={button.run}
        >
          {button.icon}
        </Button>
      ))}
    </div>
  );
}

function LinkDialog({
  open,
  labels,
  initial,
  onClose,
  onApply,
}: {
  readonly open: boolean;
  readonly labels: RichTextLabels;
  readonly initial: string;
  readonly onClose: () => void;
  readonly onApply: (href: string) => void;
}): JSX.Element {
  const inputId = useId();
  const errorId = useId();
  const [address, setAddress] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  // Each opening starts from the link under the selection.
  const [shownOpen, setShownOpen] = useState(open);
  if (open !== shownOpen) {
    setShownOpen(open);
    if (open) {
      setAddress(initial);
      setInvalid(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent closeLabel={labels.linkCancel}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const href = address.trim();
            if (!LINK_ADDRESS.test(href)) {
              setInvalid(true);
              return;
            }
            onApply(href);
          }}
        >
          <DialogHeader>
            <DialogTitle>{labels.linkTitle}</DialogTitle>
            <DialogDescription>{labels.linkDescription}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>{labels.linkAddress}</Label>
            <Input
              id={inputId}
              type="text"
              inputMode="url"
              autoComplete="url"
              value={address}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => {
                setAddress(event.target.value);
              }}
            />
            {invalid ? (
              <p id={errorId} className="text-sm font-medium text-danger">
                {labels.linkInvalid}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              {labels.linkCancel}
            </Button>
            <Button type="submit">{labels.linkApply}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
