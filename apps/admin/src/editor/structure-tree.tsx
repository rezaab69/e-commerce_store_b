// The structure pane (UX §6.2; P5.2.2, P5.2.3): the sections of the header group, the page's
// template and the footer group in order, each with its blocks. Selecting one outlines it in the
// preview; its menu changes it. Items move by dragging, by Alt with an arrow key, or by menu.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import {
  Badge,
  Button,
  cn,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  Skeleton,
} from '@sb/ui';
import {
  blockChoices,
  duplicateRefusal,
  INSTANCE_NAME_MAX,
  SECTION_CATEGORIES,
  sectionAccepts,
} from '@sb/theme-sdk/document';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  GripVerticalIcon,
  LayoutGridIcon,
  LockIcon,
  LockOpenIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react';
import {
  type JSX,
  memo,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import type { EditorClipboard } from './clipboard.ts';
import { chosenOf, type EditorStore, FOOTER_GROUP, HEADER_GROUP } from './document-store.ts';
import { useRefusalText } from './refusals.ts';
import { type LibraryPlace, libraryChoices } from './section-library.tsx';
import {
  readTemplate,
  sameTarget,
  type StructureItem,
  structureKey,
  structureOf,
  type StructureSection,
  typeNameIn,
} from './structure.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import { type StructureActions, useStructureActions } from './structure-actions.ts';
import { commandOf } from './shortcuts.ts';
import { useSortable } from './use-sortable.ts';

/** What has focus after a change: an element's row, or a template's "Add section" button. */
type FocusTarget = PreviewTarget | { readonly template: string };

const focusKey = (target: FocusTarget): string =>
  'sectionId' in target
    ? JSON.stringify([target.template, target.sectionId, target.blockId])
    : JSON.stringify([target.template]);

type Select = (target: PreviewTarget | null, others?: readonly PreviewTarget[]) => void;

interface Asking {
  readonly kind: 'rename' | 'remove';
  readonly item: StructureItem;
}

/** What every part of the tree needs. */
interface TreeContext {
  readonly text: ThemeText;
  readonly selection: PreviewTarget | null;
  /** The sections the preview cannot show. */
  readonly failing: readonly PreviewTarget[];
  /** Everything that is chosen, the selected one with it. */
  readonly chosen: readonly PreviewTarget[];
  readonly onSelect: Select;
  readonly onToggle: (target: PreviewTarget) => void;
  readonly onLibrary: (place: LibraryPlace) => void;
  readonly onSave: (targets: readonly PreviewTarget[]) => void;
  /** `null` for someone who may only look. */
  readonly actions: StructureActions | null;
  readonly ask: (asking: Asking) => void;
  readonly menu: MenuFocus;
}

/** Where focus goes when a menu closes: to what its choice was about, else back to its button. */
interface MenuFocus {
  readonly onOpenChange: (open: boolean) => void;
  readonly onCloseAutoFocus: (event: Event) => void;
}

/**
 * A menu item that may be refused. A refused one can still be reached, so that everyone can read
 * why; choosing it does nothing.
 */
function ActionItem({
  icon,
  label,
  hint,
  refused = null,
  onSelect,
}: {
  readonly icon?: ReactNode;
  readonly label: string;
  readonly hint?: string;
  readonly refused?: string | null;
  readonly onSelect: () => void;
}): JSX.Element {
  return (
    <DropdownMenuItem
      aria-disabled={refused === null ? undefined : true}
      className="aria-disabled:text-fg-muted"
      onSelect={(event) => {
        if (refused === null) onSelect();
        else event.preventDefault();
      }}
    >
      {icon}
      <span className="flex min-w-0 flex-col">
        <span>{label}</span>
        {refused === null ? null : <span className="text-xs">{refused}</span>}
      </span>
      {hint === undefined ? null : (
        <kbd aria-hidden className="ms-auto ps-4 font-sans text-xs text-fg-muted">
          {hint}
        </kbd>
      )}
    </DropdownMenuItem>
  );
}

function AddMenu({
  label,
  buttonRef,
  focusName,
  menu,
  children,
  className,
}: {
  readonly label: string;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly focusName?: string;
  readonly menu: MenuFocus;
  readonly children: ReactNode;
  readonly className?: string;
}): JSX.Element {
  return (
    <DropdownMenu onOpenChange={menu.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={buttonRef}
          variant="ghost"
          data-focus-target={focusName}
          className={cn('w-full justify-start px-2 text-sm font-normal', className)}
        >
          <PlusIcon aria-hidden />
          <span className="truncate">{label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent onCloseAutoFocus={menu.onCloseAutoFocus}>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

function AddSection({
  title,
  template,
  document,
  actions,
  context,
}: {
  readonly title: string;
  readonly template: string;
  readonly document: unknown;
  readonly actions: StructureActions;
  readonly context: TreeContext;
}): JSX.Element | null {
  const t = useTranslations('admin.editor');
  const refusalText = useRefusalText();
  const { text, menu } = context;
  const choices = libraryChoices(document, text, template);
  if (choices.length === 0) return null;
  // A theme that sorts its sections into categories; another has one list.
  const grouped = choices.some(({ category }) => category !== null);
  return (
    <AddMenu
      label={t('addSection', { place: title })}
      focusName={focusKey({ template })}
      menu={menu}
    >
      {[...SECTION_CATEGORIES, null].map((category) => {
        const offered = choices.filter((choice) => choice.category === category);
        if (offered.length === 0) return null;
        const heading = t(`categories.${category ?? 'other'}`);
        return (
          <DropdownMenuGroup key={heading} aria-label={heading}>
            {grouped ? <DropdownMenuLabel>{heading}</DropdownMenuLabel> : null}
            {offered.map(({ type, preset, name, refusal }) => (
              <ActionItem
                key={`${type}-${String(preset)}`}
                label={name}
                refused={refusal === null ? null : refusalText(refusal)}
                onSelect={() => {
                  actions.addSection(template, type, preset);
                }}
              />
            ))}
          </DropdownMenuGroup>
        );
      })}
      <DropdownMenuSeparator />
      <ActionItem
        icon={<LayoutGridIcon aria-hidden />}
        label={t('library.open')}
        onSelect={() => {
          context.onLibrary({ template, after: null });
        }}
      />
    </AddMenu>
  );
}

function AddBlock({
  section,
  document,
  actions,
  context,
}: {
  readonly section: StructureSection;
  readonly document: unknown;
  readonly actions: StructureActions;
  readonly context: TreeContext;
}): JSX.Element | null {
  const t = useTranslations('admin.editor');
  const refusalText = useRefusalText();
  const { text, menu } = context;
  const structure = readTemplate(document);
  if (structure === null) return null;
  const choices = blockChoices(structure, text.manifest, section.target.sectionId);
  if (choices.length === 0) return null;
  return (
    <AddMenu label={t('addBlock', { section: section.name })} menu={menu} className="text-fg-muted">
      {choices.map(({ type, refusal }) => (
        <ActionItem
          key={type}
          label={typeNameIn(text, 'blocks', type)}
          refused={refusal === null ? null : refusalText(refusal)}
          onSelect={() => {
            actions.addBlock(section.target, type);
          }}
        />
      ))}
    </AddMenu>
  );
}

function ItemMenu({
  item,
  index,
  count,
  document,
  actions,
  context,
}: {
  readonly item: StructureItem;
  readonly index: number;
  readonly count: number;
  readonly document: unknown;
  readonly actions: StructureActions;
  readonly context: TreeContext;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const refusalText = useRefusalText();
  const structure = readTemplate(document);
  const refusal =
    structure === null ? null : duplicateRefusal(structure, context.text.manifest, item.target);
  const { target, locked, ownLock } = item;
  const lockedText = locked ? t('refusals.locked') : null;
  return (
    <DropdownMenu onOpenChange={context.menu.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('actionsFor', { name: item.name })}
          className="size-8 shrink-0 text-inherit pointer-coarse:size-11"
        >
          <EllipsisIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={context.menu.onCloseAutoFocus}>
        <ActionItem
          icon={<PencilIcon aria-hidden />}
          label={t('rename')}
          refused={lockedText}
          onSelect={() => {
            context.ask({ kind: 'rename', item });
          }}
        />
        <ActionItem
          icon={<CopyIcon aria-hidden />}
          label={t('duplicate')}
          refused={
            refusal !== null
              ? refusalText(refusal)
              : locked && !ownLock
                ? t('refusals.sectionLocked')
                : null
          }
          onSelect={() => {
            actions.duplicate(item.target);
          }}
        />
        <ActionItem
          label={t('copy')}
          hint="Ctrl C"
          onSelect={() => {
            actions.copy([target]);
          }}
        />
        <ActionItem
          label={t('paste')}
          hint="Ctrl V"
          onSelect={() => {
            actions.paste(target, target.template);
          }}
        />
        <ActionItem
          label={t('copyStyle')}
          onSelect={() => {
            actions.copyStyle(target);
          }}
        />
        <ActionItem
          label={t('pasteStyle')}
          refused={lockedText}
          onSelect={() => {
            actions.pasteStyle([target]);
          }}
        />
        {target.blockId === null ? (
          <ActionItem
            label={t('saveForLater')}
            onSelect={() => {
              context.onSave([target]);
            }}
          />
        ) : null}
        <DropdownMenuSeparator />
        <ActionItem
          icon={item.hidden ? <EyeIcon aria-hidden /> : <EyeOffIcon aria-hidden />}
          label={item.hidden ? t('show') : t('hide')}
          refused={lockedText}
          onSelect={() => {
            actions.setHidden(item.target, !item.hidden);
          }}
        />
        <ActionItem
          icon={ownLock ? <LockOpenIcon aria-hidden /> : <LockIcon aria-hidden />}
          label={ownLock ? t('unlock') : t('lock')}
          refused={locked && !ownLock ? t('refusals.sectionLocked') : null}
          onSelect={() => {
            actions.setLocked(target, !ownLock);
          }}
        />
        <ActionItem
          icon={<ArrowUpIcon aria-hidden />}
          label={t('moveUp')}
          hint="Alt ↑"
          refused={lockedText ?? (index === 0 ? t('refusals.first') : null)}
          onSelect={() => {
            actions.step(item.target, -1);
          }}
        />
        <ActionItem
          icon={<ArrowDownIcon aria-hidden />}
          label={t('moveDown')}
          hint="Alt ↓"
          refused={lockedText ?? (index === count - 1 ? t('refusals.last') : null)}
          onSelect={() => {
            actions.step(item.target, 1);
          }}
        />
        <DropdownMenuSeparator />
        <ActionItem
          icon={<Trash2Icon aria-hidden />}
          label={t('remove')}
          refused={lockedText}
          onSelect={() => {
            context.ask({ kind: 'remove', item });
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StructureRow({
  item,
  index,
  count,
  document,
  context,
  className,
  children,
}: {
  readonly item: StructureItem;
  readonly index: number;
  /** How many are in its list. */
  readonly count: number;
  readonly document: unknown;
  readonly context: TreeContext;
  readonly className?: string;
  /** What is under it: a section's blocks. */
  readonly children?: ReactNode;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const { selection, chosen, onSelect, onToggle, actions, text } = context;
  const selected = sameTarget(item.target, selection);
  const picked = chosen.some((target) => sameTarget(target, item.target));
  const itemRef = useRef<HTMLLIElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const { template, sectionId, blockId } = item.target;
  const { dragging, edge } = useSortable({
    rowRef,
    itemRef,
    target: item.target,
    index,
    enabled: actions !== null,
    movable: !item.locked,
    accepts: (dragged) => {
      const structure = readTemplate(document);
      if (dragged.template !== template || dragged.blockId === null || structure === null) {
        return false;
      }
      const from = structure.sections[dragged.sectionId];
      const type = from?.blocks?.[dragged.blockId]?.type;
      if (type === undefined || dragged.sectionId === sectionId) return false;
      // Beside a block of another section, or into a section that has none.
      const empty = (structure.sections[sectionId]?.blockOrder ?? []).length === 0;
      return (
        (blockId !== null || empty) && sectionAccepts(structure, text.manifest, sectionId, type)
      );
    },
    onDrop: (dragged, edge) => {
      actions?.moveTo(dragged, { template, sectionId, blockId, edge });
    },
  });
  // Selected by a click in the preview, it may be out of sight here.
  useEffect(() => {
    if (selected) rowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <li
      ref={itemRef}
      className={cn(
        'relative',
        dragging && 'opacity-50',
        edge !== null &&
          'before:absolute before:inset-x-0 before:z-10 before:h-0.5 before:bg-accent',
        edge === 'before' && 'before:-top-px',
        edge === 'after' && 'before:-bottom-px',
      )}
    >
      <div
        ref={rowRef}
        className={cn(
          'flex items-center rounded-md hover:bg-surface-sunken has-aria-[current=true]:bg-accent-soft has-aria-[current=true]:text-on-accent-soft',
          className,
        )}
      >
        {actions === null ? null : (
          <GripVerticalIcon aria-hidden className="size-4 shrink-0 cursor-grab opacity-60" />
        )}
        <button
          type="button"
          data-focus-target={focusKey(item.target)}
          aria-current={picked ? 'true' : undefined}
          aria-keyshortcuts={actions === null ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) onToggle(item.target);
            else onSelect(item.target);
          }}
          onKeyDown={(event) => {
            // The editor's keys are for what is chosen: here, the row they are pressed on.
            if (!picked && commandOf(event) !== null && !event.altKey && event.key !== 'Escape') {
              onSelect(item.target);
            }
            if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
            event.preventDefault();
            actions?.step(item.target, event.key === 'ArrowUp' ? -1 : 1);
          }}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-start text-sm pointer-coarse:min-h-11"
        >
          <span className="truncate">{item.name}</span>
          {context.failing.some((target) => sameTarget(target, item.target)) ? (
            <>
              <TriangleAlertIcon aria-hidden className="ms-auto size-4 shrink-0" />
              <span className="sr-only">{t('notShown')}</span>
            </>
          ) : null}
          {item.ownLock ? (
            <>
              <LockIcon aria-hidden className="ms-auto size-3.5 shrink-0" />
              <span className="sr-only">{t('locked')}</span>
            </>
          ) : null}
          {item.hidden ? (
            <Badge className="border-current bg-transparent text-inherit">{t('hidden')}</Badge>
          ) : null}
        </button>
        {actions === null ? null : (
          <ItemMenu
            item={item}
            index={index}
            count={count}
            document={document}
            actions={actions}
            context={context}
          />
        )}
      </div>
      {children}
    </li>
  );
}

function StructureGroup({
  title,
  template,
  part,
  context,
}: {
  readonly title: string;
  readonly template: string;
  readonly part: TreePart | undefined;
  readonly context: TreeContext;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const id = `structure-${template.replaceAll('.', '-')}`;
  const { text, actions } = context;
  const sections = part === undefined ? undefined : structureOf(template, part.document, text);
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="px-2 text-xs font-semibold text-fg-muted">
        {title}
      </h3>
      {part === undefined || sections === undefined ? (
        <Skeleton className="h-16 w-full" />
      ) : sections === null ? (
        <p className="px-2 text-sm text-fg-muted">{t('unreadable')}</p>
      ) : (
        <>
          {sections.length === 0 ? (
            <p className="px-2 text-sm text-fg-muted">{t('empty')}</p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {sections.map((section, index) => (
                <StructureRow
                  key={section.target.sectionId}
                  item={section}
                  index={index}
                  count={sections.length}
                  document={part.document}
                  context={context}
                >
                  <div className="ms-4 border-s border-border ps-1 empty:hidden">
                    {section.blocks.length === 0 ? null : (
                      <ul
                        aria-label={t('blocksOf', { section: section.name })}
                        className="flex flex-col gap-0.5"
                      >
                        {section.blocks.map((block, position) => (
                          <StructureRow
                            key={block.target.blockId}
                            item={block}
                            index={position}
                            count={section.blocks.length}
                            document={part.document}
                            context={context}
                          />
                        ))}
                      </ul>
                    )}
                    {actions === null ? null : (
                      <AddBlock
                        section={section}
                        document={part.document}
                        actions={actions}
                        context={context}
                      />
                    )}
                  </div>
                </StructureRow>
              ))}
            </ul>
          )}
          {actions === null ? null : (
            <AddSection
              title={title}
              template={template}
              document={part.document}
              actions={actions}
              context={context}
            />
          )}
        </>
      )}
    </section>
  );
}

function RenameDialog({
  item,
  onRename,
  onClose,
}: {
  readonly item: StructureItem;
  readonly onRename: (name: string) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const id = useId();
  const typeName = item.typeName ?? item.name;
  const [name, setName] = useState(item.typeName === null ? '' : item.name);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            onRename(name);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('renameTitle', { name: item.name })}</DialogTitle>
            <DialogDescription>{t('renameHint', { type: typeName })}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{t('name')}</Label>
            <Input
              id={id}
              autoComplete="off"
              maxLength={INSTANCE_NAME_MAX}
              placeholder={typeName}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit">{t('renameConfirm')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface StructureTreeProps {
  readonly editor: EditorStore;
  /** The template of the page in the preview, and what it is called. */
  readonly template: string;
  readonly templateName: string;
  readonly text: ThemeText;
  readonly selection: PreviewTarget | null;
  /** The sections the preview cannot show. */
  readonly failing: readonly PreviewTarget[];
  readonly onSelect: Select;
  readonly onToggle: (target: PreviewTarget) => void;
  readonly onLibrary: (place: LibraryPlace) => void;
  readonly onSave: (targets: readonly PreviewTarget[]) => void;
  readonly clipboard: EditorClipboard;
  readonly editable: boolean;
  /** A new identifier for a section or block. */
  readonly nextId: () => string;
}

/** A part's structure, without its settings. */
interface TreePart {
  readonly document: unknown;
}

/** The structure of a part, the same until it changes: settings alone do not change it. */
function useTreePart(editor: EditorStore, key: string): TreePart | undefined {
  const structure = useStore(editor, ({ parts }) => {
    const part = parts[key];
    return part === undefined ? undefined : structureKey(part.document);
  });
  return useMemo(
    () =>
      structure === undefined
        ? undefined
        : { document: structure === null ? null : (JSON.parse(structure) as unknown) },
    [structure],
  );
}

/** Rendered again only for what it shows: its props keep their identity while others change. */
export const StructureTree = memo(function StructureTree({
  editor,
  template,
  templateName,
  text,
  selection,
  failing,
  onSelect,
  onToggle,
  onLibrary,
  onSave,
  clipboard,
  editable,
  nextId,
}: StructureTreeProps): JSX.Element {
  const t = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const treeRef = useRef<HTMLDivElement>(null);
  const header = useTreePart(editor, HEADER_GROUP);
  const page = useTreePart(editor, template);
  const footer = useTreePart(editor, FOOTER_GROUP);
  const others = useStore(editor, (state) => state.others);
  const [asking, setAsking] = useState<Asking | null>(null);
  // Where focus goes once a change is on the screen. A menu gives focus back as it closes, so what
  // was chosen in one waits for that.
  const wantedRef = useRef<string | null>(null);
  const menuRef = useRef(false);
  const settleFocus = (): boolean => {
    const wanted = wantedRef.current;
    wantedRef.current = null;
    if (wanted === null) return false;
    [...(treeRef.current?.querySelectorAll<HTMLElement>('[data-focus-target]') ?? [])]
      .find(({ dataset }) => dataset.focusTarget === wanted)
      ?.focus();
    return true;
  };
  const menu: MenuFocus = {
    onOpenChange: (open) => {
      if (open) menuRef.current = true;
    },
    onCloseAutoFocus: (event) => {
      menuRef.current = false;
      if (settleFocus()) event.preventDefault();
    },
  };
  useEffect(() => {
    if (!menuRef.current) settleFocus();
  });
  const actions = useStructureActions({
    editor,
    text,
    clipboard,
    nextId,
    select: onSelect,
    focus: (target) => {
      wantedRef.current = focusKey(target);
    },
  });
  const context: TreeContext = {
    text,
    selection,
    failing,
    chosen: chosenOf({ selection, others }),
    onSelect,
    onToggle,
    onLibrary,
    onSave,
    actions: editable ? actions : null,
    ask: setAsking,
    menu,
  };
  return (
    <div ref={treeRef} className="flex flex-col gap-4">
      <p role="status" className="sr-only">
        {actions.announcement}
      </p>
      <StructureGroup
        title={t('headerGroup')}
        template={HEADER_GROUP}
        part={header}
        context={context}
      />
      <StructureGroup title={templateName} template={template} part={page} context={context} />
      <StructureGroup
        title={t('footerGroup')}
        template={FOOTER_GROUP}
        part={footer}
        context={context}
      />
      <div className="border-t border-border pt-2">
        <button
          type="button"
          aria-current={selection === null ? 'true' : undefined}
          onClick={() => {
            onSelect(null);
          }}
          className="w-full rounded-md px-2 py-2 text-start text-sm font-medium hover:bg-surface-sunken aria-[current=true]:bg-accent-soft aria-[current=true]:text-on-accent-soft pointer-coarse:min-h-11"
        >
          {t('themeSettings')}
        </button>
      </div>
      {asking?.kind === 'rename' ? (
        <RenameDialog
          item={asking.item}
          onRename={(name) => {
            actions.rename(asking.item.target, name);
            setAsking(null);
          }}
          onClose={() => {
            wantedRef.current = focusKey(asking.item.target);
            setAsking(null);
          }}
        />
      ) : null}
      {asking?.kind === 'remove' ? (
        <ConfirmDialog
          open
          onOpenChange={() => {
            wantedRef.current = focusKey(asking.item.target);
            setAsking(null);
          }}
          title={t('removeTitle', { name: asking.item.name })}
          description={t('removeDescription')}
          confirmLabel={t('removeConfirm')}
          cancelLabel={t('cancel')}
          closeLabel={tDialog('close')}
          onConfirm={() => {
            actions.remove(asking.item.target);
            setAsking(null);
          }}
        />
      ) : null}
    </div>
  );
});
