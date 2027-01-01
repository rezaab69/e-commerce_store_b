// Content → Menus → a menu (P3.6.2; CNT-001): its title and handle, and its items up to three levels
// deep. Every item is edited in the link dialog; buttons move it among its siblings, under the one
// before it, or out of its parent, so everything works by keyboard (UX §5). Saving replaces the
// whole menu at the version read; a conflict offers to reload or overwrite (UX §5 "Save
// conflicts"). Shoppers see a saved menu at once.
import { ApiError } from '@sb/api-client';
import {
  MENU_DEPTH_MAX,
  MENU_HANDLE_MAX_LENGTH,
  MENU_ITEMS_MAX,
  MENU_TITLE_MAX_LENGTH,
  Menu as MenuSchema,
} from '@sb/contracts';
import {
  Banner,
  Button,
  ConfirmDialog,
  Input,
  Label,
  Page,
  PageHeader,
  SaveBar,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  IndentDecreaseIcon,
  IndentIncreaseIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react';
import { type JSX, useId, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type Menu, menuQuery, menusQuery } from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import { type LinkChoice, LinkDialog, useDescribeLink, useLinkTitles } from './links.tsx';
import {
  addItem,
  canNest,
  countItems,
  type EditorItem,
  editorItemsOf,
  type ItemPath,
  itemAt,
  moveItem,
  nestItem,
  removeItem,
  requestItemsOf,
  unnestItem,
  updateItem,
} from './menu-tree.ts';

interface Draft {
  readonly title: string;
  readonly handle: string;
  readonly items: readonly EditorItem[];
}

/** The dialog's target: a new item under `parent` (`[]`: at the top), or the item at `path`. */
type Editing =
  | { readonly kind: 'add'; readonly parent: ItemPath }
  | { readonly kind: 'edit'; readonly path: ItemPath };

const FORM_ID = 'menu-editor';

function draftOf(menu: Menu | null, nextKey: () => string): Draft {
  return menu === null
    ? { title: '', handle: '', items: [] }
    : { title: menu.title, handle: menu.handle, items: editorItemsOf(menu.items, nextKey) };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.title === b.title &&
    a.handle === b.handle &&
    JSON.stringify(requestItemsOf(a.items)) === JSON.stringify(requestItemsOf(b.items))
  );
}

function linksOf(items: readonly EditorItem[]): EditorItem['link'][] {
  return items.flatMap((item) => [item.link, ...linksOf(item.items)]);
}

export interface MenuEditorProps {
  readonly api: AdminApi;
  readonly storeId: string;
  /** `null` for a new menu. */
  readonly menu: Menu | null;
  readonly editable: boolean;
}

export function MenuEditor({ api, storeId, menu, editable }: MenuEditorProps): JSX.Element {
  const t = useTranslations('admin.menus.editor');
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const describeFailure = useDescribeFailure();
  const describeLink = useDescribeLink();
  const id = useId();
  const keysRef = useRef(0);
  const nextKey = () => {
    keysRef.current += 1;
    return `item-${String(keysRef.current)}`;
  };
  const [saved, setSaved] = useState<Menu | null>(menu);
  const [base, setBase] = useState<Draft>(() => draftOf(menu, nextKey));
  const [draft, setDraft] = useState<Draft>(base);
  const [conflict, setConflict] = useState<Menu | null>(null);
  const [issues, setIssues] = useState<readonly string[]>([]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [removing, setRemoving] = useState(false);
  const titles = useLinkTitles(api, storeId, linksOf(draft.items));
  const dirty = !sameDraft(base, draft);
  const total = countItems(draft.items);

  const accept = (menuSaved: Menu) => {
    const next = draftOf(menuSaved, nextKey);
    setSaved(menuSaved);
    setBase(next);
    setDraft(next);
    setConflict(null);
    setIssues([]);
    queryClient.setQueryData(menuQuery(api, storeId, menuSaved.id).queryKey, menuSaved);
  };

  const save = useMutation({
    mutationFn: async (expectedVersion: number | null) => {
      const items = requestItemsOf(draft.items);
      if (saved === null) {
        return api.createMenu({
          params: { storeId },
          body: {
            title: draft.title.trim(),
            items,
            ...(draft.handle.trim() === '' ? {} : { handle: draft.handle.trim() }),
          },
        });
      }
      return api.replaceMenu({
        params: { storeId, menuId: saved.id },
        body: { title: draft.title.trim(), handle: draft.handle.trim(), items },
        expectedVersion: expectedVersion ?? saved.version,
      });
    },
    meta: { failures: 'local' },
    onSuccess: async (result) => {
      const created = saved === null;
      accept(result);
      toast({ title: created ? t('created') : t('saved'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: menusQuery(api, storeId).queryKey });
      if (created) {
        await navigate({
          to: '/stores/$storeId/content/menus/$menuId',
          params: { storeId, menuId: result.id },
          replace: true,
          ignoreBlocker: true,
        });
      }
    },
    onError: (error) => {
      const code = problemCodeOf(error);
      if (code === 'version_conflict' && error instanceof ApiError) {
        const current = MenuSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if ((code === 'validation_error' || code === 'conflict') && error instanceof ApiError) {
        const found = (error.problem?.errors ?? []).map(({ path, code: issue, message }) =>
          path === 'handle' ? (issue === 'taken' ? t('handleTaken') : t('handleInvalid')) : message,
        );
        if (found.length > 0) {
          setIssues(found);
          return;
        }
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const remove = useMutation({
    mutationFn: (current: Menu) =>
      api.deleteMenu({
        params: { storeId, menuId: current.id },
        expectedVersion: current.version,
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('deleted'), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: menusQuery(api, storeId).queryKey });
      await navigate({
        to: '/stores/$storeId/content/menus',
        params: { storeId },
        ignoreBlocker: true,
      });
    },
    onError: (error) => {
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const change = (items: readonly EditorItem[]) => {
    setDraft((current) => ({ ...current, items }));
  };

  const confirmItem = (choice: LinkChoice) => {
    if (editing === null) return;
    if (editing.kind === 'add') {
      change(
        addItem(draft.items, editing.parent, {
          key: nextKey(),
          title: choice.title,
          link: choice.link,
          items: [],
        }),
      );
    } else {
      change(updateItem(draft.items, editing.path, choice));
    }
  };

  const editedItem = editing?.kind === 'edit' ? itemAt(draft.items, editing.path) : undefined;
  const canSave = draft.title.trim() !== '' && total <= MENU_ITEMS_MAX;

  return (
    <Page width="editor">
      <UnsavedChanges when={dirty && !save.isPending && !remove.isPending} />
      <PageHeader
        title={saved === null ? t('newTitle') : saved.title}
        back={
          <Link
            to="/stores/$storeId/content/menus"
            params={{ storeId }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('back')}
          </Link>
        }
        actions={
          saved !== null && editable ? (
            <Button
              variant="danger-outline"
              onClick={() => {
                setRemoving(true);
              }}
            >
              {t('delete')}
            </Button>
          ) : null
        }
      />
      {conflict === null ? null : (
        <Banner
          tone="warning"
          title={t('conflictTitle')}
          description={t('conflictDescription')}
          action={
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  accept(conflict);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  const version = conflict.version;
                  setSaved(conflict);
                  setConflict(null);
                  save.mutate(version);
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {issues.length === 0 ? null : (
        <Banner
          tone="danger"
          title={t('invalid')}
          description={
            <ul className="list-disc ps-5">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <form
        id={FORM_ID}
        className="mx-auto flex w-full max-w-4xl flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) save.mutate(null);
        }}
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <section className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised shadow-sm p-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-title`}>{t('fields.title')}</Label>
              <Input
                id={`${id}-title`}
                value={draft.title}
                required
                maxLength={MENU_TITLE_MAX_LENGTH}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, title: event.target.value }));
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-handle`}>{t('fields.handle')}</Label>
              <Input
                id={`${id}-handle`}
                value={draft.handle}
                dir="ltr"
                maxLength={MENU_HANDLE_MAX_LENGTH}
                aria-describedby={`${id}-handle-help`}
                onChange={(event) => {
                  setDraft((current) => ({ ...current, handle: event.target.value }));
                }}
              />
              <p id={`${id}-handle-help`} className="text-sm text-fg-muted">
                {t('handleHelp')}
              </p>
            </div>
          </section>
          <section
            aria-labelledby={`${id}-items`}
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface-raised shadow-sm p-4"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`${id}-items`} className="text-base font-semibold">
                {t('items')}
              </h2>
              <p className="text-sm text-fg-muted">
                {t('itemCount', { count: total, maximum: MENU_ITEMS_MAX, depth: MENU_DEPTH_MAX })}
              </p>
            </div>
            {draft.items.length === 0 ? (
              <p className="text-sm text-fg-muted">{t('noItems')}</p>
            ) : (
              <ItemList
                items={draft.items}
                root={draft.items}
                path={[]}
                editable={editable}
                describe={(item) => describeLink(item.link, titles)}
                onEdit={(path) => {
                  setEditing({ kind: 'edit', path });
                }}
                onAdd={(parent) => {
                  setEditing({ kind: 'add', parent });
                }}
                onChange={change}
              />
            )}
            {editable ? (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={total >= MENU_ITEMS_MAX}
                  onClick={() => {
                    setEditing({ kind: 'add', parent: [] });
                  }}
                >
                  <PlusIcon aria-hidden className="size-4" />
                  {t('addItem')}
                </Button>
              </div>
            ) : null}
          </section>
        </fieldset>
      </form>
      <SaveBar
        visible={editable && (dirty || saved === null)}
        message={saved === null ? t('newMessage') : t('unsaved')}
        discardLabel={t('discard')}
        saveLabel={saved === null ? t('create') : t('save')}
        onDiscard={() => {
          setDraft(base);
          setIssues([]);
          if (saved === null) {
            void navigate({
              to: '/stores/$storeId/content/menus',
              params: { storeId },
              ignoreBlocker: true,
            });
          }
        }}
        form={FORM_ID}
        saving={save.isPending}
      />
      <LinkDialog
        api={api}
        storeId={storeId}
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        heading={editing?.kind === 'edit' ? t('editItem') : t('addItem')}
        initial={{ title: editedItem?.title ?? '', link: editedItem?.link ?? null }}
        titles={titles}
        onConfirm={confirmItem}
      />
      {saved === null ? null : (
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={t('deleteTitle', { title: saved.title })}
          description={t('deleteDescription')}
          confirmLabel={t('delete')}
          cancelLabel={t('cancel')}
          closeLabel={t('cancel')}
          tone="danger"
          pending={remove.isPending}
          onConfirm={() => {
            remove.mutate(saved);
          }}
        />
      )}
    </Page>
  );
}

interface ItemListProps {
  readonly items: readonly EditorItem[];
  /** The whole tree, which every change starts from. */
  readonly root: readonly EditorItem[];
  readonly path: ItemPath;
  readonly editable: boolean;
  readonly describe: (item: EditorItem) => string;
  readonly onEdit: (path: ItemPath) => void;
  readonly onAdd: (parent: ItemPath) => void;
  readonly onChange: (items: readonly EditorItem[]) => void;
}

/** One level of items, each with its controls and its children. */
function ItemList({
  items,
  root,
  path,
  editable,
  describe,
  onEdit,
  onAdd,
  onChange,
}: ItemListProps): JSX.Element {
  const t = useTranslations('admin.menus.editor');
  const depth = path.length + 1;
  return (
    <ol className={depth === 1 ? 'flex flex-col gap-2' : 'flex flex-col gap-2 ps-6'}>
      {items.map((item, index) => {
        const at = [...path, index];
        const control = (
          label: string,
          icon: JSX.Element,
          action: () => void,
          enabled = true,
        ): JSX.Element => (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
            title={label}
            disabled={!enabled}
            onClick={action}
          >
            {icon}
          </Button>
        );
        return (
          <li key={item.key} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{item.title}</p>
                <p className="truncate text-sm text-fg-muted" dir="auto">
                  {describe(item)}
                </p>
              </div>
              {editable ? (
                <div className="flex flex-wrap gap-1">
                  {control(
                    t('edit', { title: item.title }),
                    <PencilIcon aria-hidden className="size-4" />,
                    () => {
                      onEdit(at);
                    },
                  )}
                  {control(
                    t('moveEarlier', { title: item.title }),
                    <ArrowUpIcon aria-hidden className="size-4" />,
                    () => {
                      onChange(moveItem(root, at, -1));
                    },
                    index > 0,
                  )}
                  {control(
                    t('moveLater', { title: item.title }),
                    <ArrowDownIcon aria-hidden className="size-4" />,
                    () => {
                      onChange(moveItem(root, at, 1));
                    },
                    index < items.length - 1,
                  )}
                  {control(
                    t('nest', { title: item.title }),
                    <IndentIncreaseIcon aria-hidden className="size-4 rtl:-scale-x-100" />,
                    () => {
                      onChange(nestItem(root, at));
                    },
                    canNest(root, at),
                  )}
                  {control(
                    t('unnest', { title: item.title }),
                    <IndentDecreaseIcon aria-hidden className="size-4 rtl:-scale-x-100" />,
                    () => {
                      onChange(unnestItem(root, at));
                    },
                    path.length > 0,
                  )}
                  {control(
                    t('addChild', { title: item.title }),
                    <PlusIcon aria-hidden className="size-4" />,
                    () => {
                      onAdd(at);
                    },
                    depth < MENU_DEPTH_MAX,
                  )}
                  {control(
                    t('remove', { title: item.title }),
                    <Trash2Icon aria-hidden className="size-4" />,
                    () => {
                      onChange(removeItem(root, at));
                    },
                  )}
                </div>
              ) : null}
            </div>
            {item.items.length === 0 ? null : (
              <ItemList
                items={item.items}
                root={root}
                path={at}
                editable={editable}
                describe={describe}
                onEdit={onEdit}
                onAdd={onAdd}
                onChange={onChange}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
