// The section library (P5-WP11; THM-013, THM-018): every ready-made section a theme offers for a
// place, found by category or by name, each with a sketch of what it is made of, and the sections
// the store has saved. A sketch is drawn from the theme's manifest, so it needs no pictures and
// works with every theme.
import type { ManifestStructure } from '@sb/contracts';
import {
  Badge,
  Button,
  cn,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useToast,
} from '@sb/ui';
import {
  type Refusal,
  SECTION_CATEGORIES,
  type SectionCategory,
  sectionChoices,
} from '@sb/theme-sdk/document';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, type SavedSection, savedSectionsQuery } from '../api.ts';
import { useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { labelOf } from '../themes/settings-values.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import { readSections } from './clipboard.ts';
import { useRefusalText } from './refusals.ts';
import { readTemplate, typeNameIn } from './structure.ts';
import type { StructureActions } from './structure-actions.ts';

/** Where the chosen section goes. */
export interface LibraryPlace {
  readonly template: string;
  /** The section it comes after; `null` for last. */
  readonly after: string | null;
}

interface Choice {
  readonly type: string;
  readonly preset: number;
  readonly name: string;
  readonly refusal: Refusal | null;
  readonly category: SectionCategory | null;
}

const categoryOf = (category: string | undefined): SectionCategory | null =>
  SECTION_CATEGORIES.find((known) => known === category) ?? null;

/** Every preset that may go in `template`; a type without any is one, with its defaults. */
export function libraryChoices(
  document: unknown,
  text: ThemeText,
  template: string,
): readonly Choice[] {
  const structure = readTemplate(document);
  if (structure === null) return [];
  return sectionChoices(structure, text.manifest, template).flatMap(
    ({ type, presets, refusal }) => {
      const category = categoryOf(text.manifest.sections[type]?.category);
      const names =
        presets.length === 0
          ? [typeNameIn(text, 'sections', type)]
          : presets.map((name) => labelOf(text.messages, name));
      return names.map((name, preset) => ({ type, preset, name, refusal, category }));
    },
  );
}

type Piece = 'picture' | 'heading' | 'text' | 'button' | 'cards' | 'columns';

/** What a section shows, as far as its settings and blocks tell. */
function piecesOf(manifest: ManifestStructure, type: string): readonly Piece[] {
  const section = manifest.sections[type];
  if (section === undefined) return [];
  const settings = Object.entries(section.settings);
  const has = (...kinds: readonly string[]) =>
    settings.some(([, { kind }]) => kinds.includes(kind));
  const pieces: Piece[] = [];
  if (has('image', 'video_url')) pieces.push('picture');
  if (settings.some(([key]) => /heading|title/i.test(key))) pieces.push('heading');
  if (has('richtext', 'textarea', 'html')) pieces.push('text');
  if (has('product_list', 'collection_list', 'collection', 'blog', 'product')) pieces.push('cards');
  if (has('link')) pieces.push('button');
  if (section.blocks.length > 0) pieces.push('columns');
  return pieces.length === 0 ? ['heading', 'text'] : pieces;
}

const BAR = 'rounded-sm bg-current';

function Sketch({ pieces }: { readonly pieces: readonly Piece[] }): JSX.Element {
  return (
    <div
      aria-hidden
      className="flex h-24 flex-col items-center justify-center gap-1.5 overflow-hidden rounded-md border border-border bg-surface-sunken p-2 text-fg-muted"
    >
      {pieces.slice(0, 4).map((piece) => {
        switch (piece) {
          case 'picture':
            return <span key={piece} className={cn(BAR, 'min-h-4 w-full flex-1 opacity-30')} />;
          case 'heading':
            return <span key={piece} className={cn(BAR, 'h-1.5 w-1/2 shrink-0 opacity-80')} />;
          case 'text':
            return <span key={piece} className={cn(BAR, 'h-1 w-3/4 shrink-0 opacity-40')} />;
          case 'button':
            return <span key={piece} className={cn(BAR, 'h-2.5 w-10 shrink-0 opacity-70')} />;
          case 'cards':
          case 'columns':
            return (
              <span key={piece} className="grid min-h-5 w-full flex-1 grid-cols-4 gap-1">
                {[0, 1, 2, 3].map((column) => (
                  <span
                    key={column}
                    className={cn(BAR, piece === 'cards' ? 'opacity-40' : 'opacity-20')}
                  />
                ))}
              </span>
            );
        }
      })}
    </div>
  );
}

function Card({
  name,
  pieces,
  note,
  refused,
  onChoose,
}: {
  readonly name: string;
  readonly pieces: readonly Piece[];
  readonly note: string | null;
  readonly refused: string | null;
  readonly onChoose: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      aria-disabled={refused === null ? undefined : true}
      onClick={() => {
        if (refused === null) onChoose();
      }}
      className="flex w-full flex-col gap-2 rounded-lg border border-border bg-surface-raised shadow-sm p-2 text-start text-sm hover:border-accent focus-visible:outline-2 focus-visible:outline-focus aria-disabled:opacity-60"
    >
      <Sketch pieces={pieces} />
      <span className="font-medium">{name}</span>
      {note === null ? null : <span className="text-xs text-fg-muted">{note}</span>}
      {refused === null ? null : <span className="text-xs text-fg-muted">{refused}</span>}
    </button>
  );
}

const SAVED = 'saved';
const ALL = 'all';

export function SectionLibrary({
  api,
  storeId,
  text,
  document,
  place,
  actions,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly text: ThemeText;
  /** The template the place is in. */
  readonly document: unknown;
  readonly place: LibraryPlace;
  readonly actions: StructureActions;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const refusalText = useRefusalText();
  const searchId = useId();
  const [search, setSearch] = useState('');
  const [shelf, setShelf] = useState<string>(ALL);
  const saved = useQuery(savedSectionsQuery(api, storeId));
  const choices = libraryChoices(document, text, place.template);
  const wanted = search.trim().toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(wanted);
  const categories = [...SECTION_CATEGORIES, null].filter((category) =>
    choices.some((choice) => choice.category === category),
  );
  const shown = choices.filter(
    ({ name, category }) => (shelf === ALL || shelf === (category ?? 'other')) && matches(name),
  );
  const kept = (saved.data?.data ?? []).filter(({ name }) => matches(name));
  const shelves = [
    { key: ALL, label: t('library.all') },
    ...categories.map((category) => ({
      key: category ?? 'other',
      label: t(`categories.${category ?? 'other'}`),
    })),
    { key: SAVED, label: t('library.saved') },
  ];
  const keptInAll = shelf === ALL && kept.length > 0;
  const keptShelf = (
    <SavedShelf
      api={api}
      storeId={storeId}
      text={text}
      saved={kept}
      loading={saved.isPending}
      onChoose={(sections) => {
        if (actions.insert(place.template, sections, place.after)) onClose();
      }}
    />
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')} className="max-h-[90dvh] w-full max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('library.title')}</DialogTitle>
          <DialogDescription>{t('library.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={searchId}>{t('library.search')}</Label>
          <Input
            id={searchId}
            type="search"
            autoComplete="off"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
            }}
          />
        </div>
        <div role="group" aria-label={t('library.shelves')} className="flex flex-wrap gap-1.5">
          {shelves.map(({ key, label }) => (
            <Button
              key={key}
              type="button"
              variant={key === shelf ? 'secondary' : 'ghost'}
              aria-pressed={key === shelf}
              className="h-8 px-3 text-sm pointer-coarse:h-11"
              onClick={() => {
                setShelf(key);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="min-h-64 overflow-y-auto">
          {shelf === SAVED ? (
            saved.isError ? (
              <ListFailed error={saved.error} retry={() => void saved.refetch()} />
            ) : (
              keptShelf
            )
          ) : shown.length === 0 && !keptInAll ? (
            <p className="text-sm text-fg-muted">{t('library.nothing')}</p>
          ) : (
            <div className="flex flex-col gap-4">
              <ul className="grid grid-cols-2 gap-3 empty:hidden sm:grid-cols-3 lg:grid-cols-4">
                {shown.map(({ type, preset, name, refusal }) => {
                  const typeName = typeNameIn(text, 'sections', type);
                  return (
                    <li key={`${type}-${String(preset)}`}>
                      <Card
                        name={name}
                        pieces={piecesOf(text.manifest, type)}
                        note={typeName === name ? null : typeName}
                        refused={refusal === null ? null : refusalText(refusal)}
                        onChoose={() => {
                          actions.addSection(place.template, type, preset, place.after);
                          onClose();
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
              {keptInAll ? (
                <section aria-label={t('library.saved')} className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">{t('library.saved')}</h3>
                  {keptShelf}
                </section>
              ) : null}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SavedShelf({
  api,
  storeId,
  text,
  saved,
  loading,
  onChoose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly text: ThemeText;
  readonly saved: readonly SavedSection[];
  readonly loading: boolean;
  readonly onChoose: (sections: NonNullable<ReturnType<typeof readSections>>) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<SavedSection | null>(null);
  const remove = useMutation({
    mutationFn: (savedSectionId: string) =>
      api.deleteSavedSection({ params: { storeId, savedSectionId } }),
    meta: { failures: 'local' },
    onSettled: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: savedSectionsQuery(api, storeId).queryKey });
    },
    onError: (error) => {
      toast({
        title: t('library.deleteFailed'),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });
  if (loading) return <p className="text-sm text-fg-muted">{t('library.loading')}</p>;
  if (saved.length === 0) return <p className="text-sm text-fg-muted">{t('library.noneSaved')}</p>;
  return (
    <>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {saved.map((item) => {
          const sections = readSections(item.sections);
          const types = sections?.map(({ type }) => type) ?? [];
          const known = types.some((type) => text.manifest.sections[type] !== undefined);
          return (
            <li key={item.id} className="flex flex-col gap-1">
              <Card
                name={item.name}
                pieces={piecesOf(text.manifest, types[0] ?? '')}
                note={t('library.sections', { count: types.length })}
                refused={known ? null : t('library.otherTheme')}
                onChoose={() => {
                  if (sections !== null) onChoose(sections);
                }}
              />
              <Button
                type="button"
                variant="danger-ghost"
                className="h-8 w-fit px-2 text-xs font-normal pointer-coarse:h-11"
                aria-label={t('library.deleteOf', { name: item.name })}
                onClick={() => {
                  setDeleting(item);
                }}
              >
                <Trash2Icon aria-hidden className="size-3.5" />
                {t('library.delete')}
              </Button>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={() => {
          setDeleting(null);
        }}
        title={t('library.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('library.deleteDescription')}
        confirmLabel={t('library.delete')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting !== null) remove.mutate(deleting.id);
        }}
      />
    </>
  );
}

/** Keeps the chosen sections under a name. */
export function SaveSectionDialog({
  api,
  storeId,
  themeSlug,
  sections,
  suggested,
  onClose,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly themeSlug: string;
  readonly sections: readonly Readonly<Record<string, unknown>>[];
  /** The name to begin with. */
  readonly suggested: string;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.editor.library');
  const tEditor = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const queryClient = useQueryClient();
  const id = useId();
  const [name, setName] = useState(suggested);
  const save = useMutation({
    mutationFn: () =>
      api.createSavedSection({
        params: { storeId },
        body: { name: name.trim(), themeSlug, sections: sections.map((it) => ({ ...it })) },
      }),
    meta: { failures: 'local' },
    onSuccess: async () => {
      toast({ title: t('savedToast'), tone: 'success' });
      onClose();
      await queryClient.invalidateQueries({ queryKey: savedSectionsQuery(api, storeId).queryKey });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() !== '') save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {t('saveTitle')}
              <Badge>{t('sections', { count: sections.length })}</Badge>
            </DialogTitle>
            <DialogDescription>{t('saveDescription')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{tEditor('name')}</Label>
            <Input
              id={id}
              required
              autoComplete="off"
              maxLength={80}
              value={name}
              aria-invalid={save.isError ? true : undefined}
              aria-describedby={save.isError ? `${id}-error` : undefined}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            {save.isError ? (
              <p id={`${id}-error`} role="alert" className="text-sm text-danger">
                {describeFailure(save.error)}
              </p>
            ) : null}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              {tEditor('cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending || name.trim() === ''}>
              {t('save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
