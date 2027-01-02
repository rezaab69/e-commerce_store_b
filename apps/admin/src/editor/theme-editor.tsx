// The visual editor (UX §6.2; storefront §12; P5-WP1): the structure at the inline start, the
// store itself in the middle and the inspector at the inline end. On narrow screens the two side
// panes open over the preview. The structure (P5-WP2) and the settings (P5-WP3) can be changed: each
// change is saved to the working copy, and the preview is then rendered again.
import {
  type JsonPatchBody,
  ThemeSettings as ThemeSettingsAnswer,
  ThemeTemplate as ThemeTemplateAnswer,
} from '@sb/contracts';
import { ApiError } from '@sb/api-client';
import type { EditorMessage, PreviewMessage, PreviewTarget } from '@sb/contracts/editor-bridge';
import type { IdGenerator, JsonPatch } from '@sb/core';
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  useToast,
} from '@sb/ui';
import {
  type QueryClient,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeftIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  KeyboardIcon,
  ListTreeIcon,
  MonitorIcon,
  PanelRightIcon,
  RefreshCwIcon,
  SmartphoneIcon,
  TabletIcon,
} from 'lucide-react';
import { type JSX, useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  type AdminApi,
  type MeStore,
  storeQuery,
  type ThemeInstance,
  themePreviewQuery,
  themeQuery,
  themeSettingsQuery,
  themesQuery,
  themeTemplateQuery,
} from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { storefrontUrl } from '../env.ts';
import { problemCodeOf, problemMeta, useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { can } from '../shell/navigation.ts';
import { HistoryDialog } from '../themes/history-dialog.tsx';
import { previewAddress } from '../themes/preview-address.ts';
import { PublishDialog, usePlaceNames } from '../themes/publish-dialog.tsx';
import { ShareDialog } from '../themes/share-dialog.tsx';
import { useTemplateNames } from '../themes/template-names.ts';
import { type ThemeText, useThemeText } from '../themes/theme-text.ts';
import {
  createEditorStore,
  type EditorStore,
  FOOTER_GROUP,
  HEADER_GROUP,
  isDirty,
  THEME_SETTINGS,
} from './document-store.ts';
import { Canvas } from './canvas.tsx';
import { createCanvasStore } from './canvas-store.ts';
import { createClipboard } from './clipboard.ts';
import { editableText, storeText } from './element-settings.ts';
import { type Device, DEVICES, type Zoom, ZOOMS } from './frame-layout.ts';
import { HistoryControls, SaveStatus } from './history-controls.tsx';
import { Inspector } from './inspector.tsx';
import { PreviewFrame, type PreviewHandle } from './preview-frame.tsx';
import { PresenceNotice } from './presence.tsx';
import { createSaver } from './saver.ts';
import type { LibraryPlace } from './section-library.tsx';
import { repeatKey } from './shortcuts.ts';
import { StructureTree } from './structure-tree.tsx';
import { followStyles } from './style-changes.ts';
import { TemplateSwitcher } from './template-switcher.tsx';
import { Workbench, type WorkbenchHandle } from './workbench.tsx';

const DEVICE_ICONS = { desktop: MonitorIcon, tablet: TabletIcon, mobile: SmartphoneIcon };

interface EditorProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
  /** Identifiers for new sections and blocks. */
  readonly ids: IdGenerator;
}

export function ThemeEditor({ api, store, themeId, ids }: EditorProps): JSX.Element {
  const t = useTranslations('admin.editor');
  const theme = useQuery(themeQuery(api, store.id, themeId));
  const { query: answer, text } = useThemeText(api, store.id, themeId);
  const details = useQuery(storeQuery(api, store.id));
  const session = useQuery(themePreviewQuery(api, store.id, themeId));
  const queryClient = useQueryClient();
  // Counts how often the whole theme was replaced by another state of it: the editor starts anew.
  const [state, setState] = useState(0);

  const queries = [theme, answer, details, session];
  const failed = queries.find((query) => query.data === undefined && query.isError);
  if (failed !== undefined) {
    return (
      <main className="p-6">
        <ListFailed
          error={failed.error}
          retry={() => {
            for (const query of queries) if (query.isError) void query.refetch();
          }}
        />
      </main>
    );
  }
  if (text === null) {
    return (
      <main className="p-6">
        <Banner tone="danger" title={t('unreadable')} description={t('unreadableDescription')} />
      </main>
    );
  }
  if (
    theme.data === undefined ||
    details.data === undefined ||
    session.data === undefined ||
    text === undefined
  ) {
    return (
      <main className="p-6">
        <LoadingState label={t('loading')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-96 w-full" />
        </LoadingState>
      </main>
    );
  }
  return (
    <Editor
      key={state}
      api={api}
      store={store}
      themeId={themeId}
      ids={ids}
      theme={theme.data}
      text={text}
      storeUrl={storefrontUrl(details.data.primaryDomain)}
      token={session.data.token}
      renewSession={() => void session.refetch()}
      onReplaced={(instance) => {
        const key = ['stores', store.id, 'themes', themeId] as const;
        queryClient.setQueryData(themeQuery(api, store.id, themeId).queryKey, instance);
        queryClient.removeQueries({ queryKey: [...key, 'templates'] });
        queryClient.removeQueries({ queryKey: [...key, 'settings'] });
        void queryClient.invalidateQueries({ queryKey: themesQuery(api, store.id).queryKey });
        setState((count) => count + 1);
      }}
    />
  );
}

/** Keeps the store's parts of the page as the API has them; their queries, to load them again. */
function useTemplates(
  { api, store, themeId }: Omit<EditorProps, 'ids'>,
  editor: EditorStore,
  template: string,
): { readonly error: Error | null; readonly refetch: () => void } {
  const queries = useQueries({
    queries: [HEADER_GROUP, template, FOOTER_GROUP].map((key) =>
      themeTemplateQuery(api, store.id, themeId, key),
    ),
  });
  const [header, page, footer] = queries.map(({ data }) => data);
  useEffect(() => {
    for (const answer of [header, page, footer]) {
      if (answer !== undefined) {
        editor.getState().load(answer.key, answer.document, answer.version);
      }
    }
  }, [editor, header, page, footer]);
  return {
    error: queries.find(({ data, isError }) => data === undefined && isError)?.error ?? null,
    refetch: () => {
      for (const query of queries) void query.refetch();
    },
  };
}

/** Keeps the theme's own settings as the API has them. */
function useThemeSettings(
  { api, store, themeId }: Omit<EditorProps, 'ids'>,
  editor: EditorStore,
): { readonly error: Error | null; readonly refetch: () => void } {
  const { data, error, refetch } = useQuery(themeSettingsQuery(api, store.id, themeId));
  useEffect(() => {
    if (data !== undefined) editor.getState().load(THEME_SETTINGS, data.settings, data.version);
  }, [editor, data]);
  return { error: data === undefined ? error : null, refetch: () => void refetch() };
}

function Editor({
  api,
  store,
  themeId,
  ids,
  theme,
  text,
  storeUrl,
  token,
  renewSession,
  onReplaced,
}: EditorProps & {
  readonly theme: ThemeInstance;
  readonly text: ThemeText;
  readonly storeUrl: string;
  readonly token: string;
  readonly renewSession: () => void;
  /** The theme now holds another state than the one that is open. */
  readonly onReplaced: (theme: ThemeInstance) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const [editor] = useState(createEditorStore);
  const [canvas] = useState(createCanvasStore);
  const [clipboard] = useState(() => createClipboard(store.id));
  const workbenchRef = useRef<WorkbenchHandle>(null);
  const page = useStore(editor, (state) => state.page);
  const selection = useStore(editor, (state) => state.selection);
  const templates = useTemplates({ api, store, themeId }, editor, page.template);
  const settings = useThemeSettings({ api, store, themeId }, editor);
  const pages = useStore(editor, (state) => state.pages);
  const nameOf = useTemplateNames();
  const { name, role } = theme;
  const editable = can(store, 'themes:write');
  const previewRef = useRef<PreviewHandle>(null);
  const [start, setStart] = useState({ attempt: 0, path: '/' });
  const saving = useSaving({ api, store, themeId }, editor, {
    onSaved: () => {
      previewRef.current?.send({ type: 'refresh' });
    },
    // What the preview showed ahead of the server is given up too: it starts anew.
    onReloaded: () => {
      setStart(({ attempt }) => ({ attempt: attempt + 1, path: editor.getState().page.path }));
    },
  });
  // The sections of the page that the preview cannot show.
  const [failing, setFailing] = useState<readonly PreviewTarget[]>([]);
  const [opened, setOpened] = useState(token);
  const [device, setDevice] = useState<Device>('desktop');
  const [zoom, setZoom] = useState<Zoom>('fit');
  // Which side pane is open over the preview on a narrow screen; on a wide one both always are.
  const [pane, setPane] = useState<'structure' | 'inspector' | null>(null);

  // A renewed session opens the preview again where it is: the old token is about to expire.
  // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- whether the session was renewed; both are this browser's own
  if (opened !== token) {
    setOpened(token);
    setStart(({ attempt }) => ({ attempt: attempt + 1, path: page.path }));
  }

  // The structure and the inspector are rendered again only for what they show, so that the preview
  // is not kept waiting while someone types (NFR-PERF-08): what they are given keeps its identity.
  const send = useCallback((message: EditorMessage) => {
    previewRef.current?.send(message);
  }, []);
  const showSelection = useCallback(() => {
    const { selection: target, others } = editor.getState();
    send({
      type: 'select',
      target,
      ...(others.length === 0 ? {} : { others: others.slice(0, 100) }),
    });
  }, [editor, send]);
  const select = useCallback(
    (target: PreviewTarget | null, others: readonly PreviewTarget[] = []) => {
      editor.getState().select(target, others);
      showSelection();
    },
    [editor, showSelection],
  );
  const toggle = useCallback(
    (target: PreviewTarget) => {
      editor.getState().toggle(target);
      showSelection();
    },
    [editor, showSelection],
  );
  const act = useCallback<WorkbenchHandle['act']>((run) => {
    workbenchRef.current?.act(run);
  }, []);
  const openLibrary = useCallback((place: LibraryPlace) => {
    workbenchRef.current?.openLibrary(place);
  }, []);
  const saveSections = useCallback((targets: readonly PreviewTarget[]) => {
    workbenchRef.current?.save(targets);
  }, []);
  useEffect(() => followStyles(editor, send), [editor, send]);

  /** Lets a text be edited where it stands, or takes whoever wants to change it to its field. */
  const editText = (target: PreviewTarget, setting: string) => {
    select(target);
    if (!editable) return;
    const field = editableText(editor, text, target, setting);
    if (field !== null) {
      send({ type: 'edit', target, setting, ...field });
      return;
    }
    setPane('inspector');
    setTimeout(() => {
      const controls = document.querySelectorAll<HTMLElement>(
        `#editor-inspector [id^="setting-${CSS.escape(setting)}-"]`,
      );
      controls[0]?.focus();
    });
  };
  const nextId = useCallback(() => ids.next(), [ids]);
  const onMessage = (message: PreviewMessage) => {
    const state = editor.getState();
    switch (message.type) {
      case 'selected':
        if (message.additive === true) toggle(message.target);
        else state.select(message.target);
        return;
      case 'section-error':
        setFailing(message.targets);
        return;
      case 'geometry':
        canvas.setState({ geometry: message.geometry });
        return;
      case 'drop-place':
        canvas.setState({ dropPlace: message.place });
        return;
      case 'key':
        repeatKey(message.pressed);
        return;
      case 'edit-asked':
        editText(message.target, message.setting);
        return;
      case 'edited':
        if (editable) storeText(editor, text, message.target, message.setting, message.value);
        return;
      case 'ready':
        setFailing([]);
        canvas.setState({ geometry: null, dropPlace: null });
        break;
      case 'navigated':
        break;
    }
    state.show({ path: message.path, template: message.template });
    showSelection();
  };

  const selectedPart = selection?.template ?? THEME_SETTINGS;
  const failed = Object.keys(saving.failures).length > 0;

  /** Shows the page that a part of the theme is on, unless it is on every page or this one. */
  const showPageOf = (part: string) => {
    if ([THEME_SETTINGS, HEADER_GROUP, FOOTER_GROUP, page.template].includes(part)) return;
    const path = pages[part];
    if (path !== undefined) send({ type: 'navigate', path });
  };

  return (
    <div data-full-window className="flex h-dvh flex-col">
      <header
        data-own-keys
        className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-2 py-2"
      >
        <Button variant="ghost" asChild>
          <Link
            to="/stores/$storeId/online-store/themes"
            params={{ storeId: store.id }}
            aria-label={t('exitLabel')}
          >
            <ArrowLeftIcon aria-hidden className="rtl:-scale-x-100" />
            {t('exit')}
          </Link>
        </Button>
        <h1 className="truncate text-sm font-semibold">{name}</h1>
        <Badge tone={role === 'published' ? 'success' : 'neutral'}>{t(`roles.${role}`)}</Badge>
        <TemplateSwitcher
          api={api}
          store={store}
          themeId={themeId}
          template={page.template}
          nameOf={nameOf}
          lastPageOf={(template) => pages[template]}
          page={page.path}
          editable={editable}
          onOpen={(path) => {
            previewRef.current?.send({ type: 'navigate', path });
          }}
        />
        {editable ? <SaveStatus editor={editor} failed={failed} /> : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {editable ? <HistoryControls editor={editor} onStep={showPageOf} /> : null}
          <PaneToggle pane="structure" open={pane} onChange={setPane} label={t('structure')} />
          <PaneToggle pane="inspector" open={pane} onChange={setPane} label={t('inspector')} />
          <div role="group" aria-label={t('device')} className="flex gap-1">
            {DEVICES.map((option) => {
              const Icon = DEVICE_ICONS[option];
              return (
                <Button
                  key={option}
                  variant={option === device ? 'secondary' : 'ghost'}
                  size="icon"
                  aria-pressed={option === device}
                  aria-label={t(`devices.${option}`)}
                  title={t(`devices.${option}`)}
                  onClick={() => {
                    setDevice(option);
                  }}
                >
                  <Icon aria-hidden />
                </Button>
              );
            })}
          </div>
          <Select
            value={zoom}
            onValueChange={(value) => {
              const chosen = ZOOMS.find((option) => option === value);
              if (chosen !== undefined) setZoom(chosen);
            }}
          >
            <SelectTrigger aria-label={t('zoom')} className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ZOOMS.map((option) => (
                <SelectItem key={option} value={option}>
                  {option === 'fit' ? t('zoomFit') : `${option}%`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('shortcuts.title')}
            title={t('shortcuts.title')}
            onClick={() => {
              workbenchRef.current?.openHelp();
            }}
          >
            <KeyboardIcon aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('refresh')}
            title={t('refresh')}
            onClick={() => {
              templates.refetch();
              settings.refetch();
              previewRef.current?.send({ type: 'refresh' });
            }}
          >
            <RefreshCwIcon aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" asChild>
            <a
              href={previewAddress(storeUrl, page.path, token)}
              target="_blank"
              rel="noreferrer"
              aria-label={t('openPreview')}
              title={t('openPreview')}
            >
              <ExternalLinkIcon aria-hidden />
            </a>
          </Button>
          <ThemeActions
            api={api}
            store={store}
            theme={theme}
            editor={editor}
            storeUrl={storeUrl}
            settle={saving.settle}
            onReplaced={onReplaced}
            onPublished={() => {
              templates.refetch();
              settings.refetch();
            }}
            onShow={(target) => {
              if (target !== null) showPageOf(target.template);
              select(target);
              setPane('inspector');
            }}
          />
        </div>
      </header>
      <PresenceNotice api={api} storeId={store.id} themeId={themeId} />
      <UnsavedGuard editor={editor} />
      <div className="relative flex min-h-0 flex-1">
        <nav
          id="editor-structure"
          aria-label={t('structure')}
          data-open={pane === 'structure'}
          className="hidden w-64 shrink-0 overflow-y-auto border-e border-border bg-surface p-2 data-[open=true]:absolute data-[open=true]:inset-y-0 data-[open=true]:start-0 data-[open=true]:z-10 data-[open=true]:block data-[open=true]:shadow-lg lg:static! lg:block lg:shadow-none!"
        >
          <SavingFailures {...saving} />
          {templates.error === null ? (
            <StructureTree
              editor={editor}
              template={page.template}
              templateName={nameOf(page.template)}
              text={text}
              selection={selection}
              failing={failing}
              onSelect={select}
              onToggle={toggle}
              onLibrary={openLibrary}
              onSave={saveSections}
              clipboard={clipboard}
              editable={editable}
              nextId={nextId}
            />
          ) : (
            <ListFailed error={templates.error} retry={templates.refetch} />
          )}
        </nav>
        <main aria-label={t('preview')} className="flex min-w-0 flex-1 flex-col">
          <PreviewFrame
            key={start.attempt}
            ref={previewRef}
            storeUrl={storeUrl}
            token={token}
            startPath={start.path}
            device={device}
            zoom={zoom}
            onMessage={onMessage}
            onRestart={() => {
              setStart(({ attempt }) => ({ attempt: attempt + 1, path: '/' }));
              renewSession();
            }}
          >
            {(layout) =>
              editable ? (
                <Canvas
                  {...{ editor, canvas, text, device, layout, send, act }}
                  onAddAfter={({ template, sectionId }) => {
                    openLibrary({ template, after: sectionId });
                  }}
                />
              ) : null
            }
          </PreviewFrame>
        </main>
        <aside
          id="editor-inspector"
          data-own-keys
          aria-label={t('inspector')}
          data-open={pane === 'inspector'}
          className="hidden w-80 max-w-full shrink-0 overflow-y-auto border-s border-border bg-surface p-4 data-[open=true]:absolute data-[open=true]:inset-y-0 data-[open=true]:end-0 data-[open=true]:z-10 data-[open=true]:block data-[open=true]:shadow-lg lg:static! lg:block lg:shadow-none!"
        >
          {selection === null && settings.error !== null ? (
            <ListFailed error={settings.error} retry={settings.refetch} />
          ) : (
            <Inspector
              api={api}
              storeId={store.id}
              editor={editor}
              text={text}
              selection={selection}
              failure={saving.failures[selectedPart]}
              failing={failing}
              editable={editable}
              canUpload={can(store, 'media:write')}
              send={send}
              canvas={canvas}
              device={device}
              onDevice={setDevice}
              act={act}
              onSave={saveSections}
            />
          )}
        </aside>
      </div>
      <Workbench
        ref={workbenchRef}
        {...{ api, editor, text, clipboard, nextId, select, editable }}
        storeId={store.id}
        themeSlug={theme.theme.slug}
      />
    </div>
  );
}

/** Asks before leaving while the API lacks any change. */
function UnsavedGuard({ editor }: { readonly editor: EditorStore }): JSX.Element {
  return <UnsavedChanges when={useStore(editor, isDirty)} />;
}

interface Saving {
  /** What could not be saved, by part. */
  readonly failures: Readonly<Record<string, unknown>>;
  readonly retry: (part: string) => void;
  /** Gives up the changes to a part, and takes it as the API has it. */
  readonly reload: (part: string) => Promise<void>;
  /** Resolves once nothing waits to be saved, or cannot be. */
  readonly settle: () => Promise<void>;
}

/** The part as the API has it, which a version conflict answers; `null` when it is unreadable. */
function currentOf(
  part: string,
  error: ApiError,
): { readonly document: unknown; readonly version: number } | null {
  if (part === THEME_SETTINGS) {
    const { data } = ThemeSettingsAnswer.safeParse(error.current);
    return data === undefined ? null : { document: data.settings, version: data.version };
  }
  return ThemeTemplateAnswer.safeParse(error.current).data ?? null;
}

/** The API's calls for the parts of the working copy: the theme's settings, or a template. */
function partsOf({ api, store, themeId }: Omit<EditorProps, 'ids'>, queryClient: QueryClient) {
  const params = { storeId: store.id, themeId };
  return {
    save: async (
      part: string,
      expectedVersion: number,
      patch: JsonPatch,
    ): Promise<{ document: unknown; version: number }> => {
      const body = { patch: patch as JsonPatchBody };
      if (part === THEME_SETTINGS) {
        const answer = await api.patchThemeSettings({ params, expectedVersion, body });
        const { queryKey } = themeSettingsQuery(api, store.id, themeId);
        queryClient.setQueryData(queryKey, answer);
        return { document: answer.settings, version: answer.version };
      }
      const answer = await api.patchThemeTemplate({
        params: { ...params, key: part },
        expectedVersion,
        body,
      });
      const { queryKey } = themeTemplateQuery(api, store.id, themeId, part);
      queryClient.setQueryData(queryKey, answer);
      return answer;
    },
    load: async (part: string): Promise<{ document: unknown; version: number }> => {
      if (part === THEME_SETTINGS) {
        const query = { ...themeSettingsQuery(api, store.id, themeId), staleTime: 0 };
        const { settings, version } = await queryClient.query(query);
        return { document: settings, version };
      }
      return queryClient.query({
        ...themeTemplateQuery(api, store.id, themeId, part),
        staleTime: 0,
      });
    },
  };
}

/**
 * Saves every change to the working copy as it is made: `onSaved` once the API has every change of
 * a part, `onReloaded` once those of a part were given up.
 */
function useSaving(
  { api, store, themeId }: Omit<EditorProps, 'ids'>,
  editor: EditorStore,
  { onSaved, onReloaded }: { readonly onSaved: () => void; readonly onReloaded: () => void },
): Saving {
  const t = useTranslations('admin.editor');
  const toast = useToast();
  const placeOf = usePlaceNames();
  const queryClient = useQueryClient();
  const saved = useEffectEvent(onSaved);
  const rebasedRef = useRef<(part: string, error: unknown) => boolean>(() => false);
  useEffect(() => {
    // Someone else saved it first: our changes go on top of theirs where they do not meet.
    rebasedRef.current = (part, error) => {
      if (problemCodeOf(error) !== 'version_conflict' || !(error instanceof ApiError)) return false;
      const current = currentOf(part, error);
      if (current === null) return false;
      if (!editor.getState().rebase(part, current.document, current.version)) return false;
      toast({
        title: t('merged', { part: placeOf(part === THEME_SETTINGS ? null : part) }),
        description: t('mergedDescription'),
      });
      return true;
    };
  });
  const parts = partsOf({ api, store, themeId }, queryClient);
  const [saver] = useState(() =>
    createSaver({
      editor,
      save: parts.save,
      refused: (error) => problemCodeOf(error) === 'validation_error',
      rebased: (part, error) => rebasedRef.current(part, error),
    }),
  );
  useEffect(
    () =>
      saver.start(() => {
        saved();
        // The published theme now has something to publish, here and on the themes screen.
        const { queryKey } = themeQuery(api, store.id, themeId);
        queryClient.setQueryData(queryKey, (theme) =>
          theme?.role === 'published' && !theme.hasUnpublishedChanges
            ? { ...theme, hasUnpublishedChanges: true }
            : theme,
        );
        for (const key of [queryKey, themesQuery(api, store.id).queryKey]) {
          void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
        }
      }),
    [saver, api, store.id, themeId, queryClient],
  );
  return {
    failures: useStore(saver.state, (state) => state.failures),
    retry: (part) => {
      saver.retry(part);
    },
    reload: async (part) => {
      const { document, version } = await parts.load(part);
      editor.getState().reset(part, document, version);
      saver.retry(part);
      onReloaded();
    },
    settle: () => saver.settle(),
  };
}

/** Publishing, and the menu with the theme's history, its preview links and discarding (P5-WP4). */
function ThemeActions({
  api,
  store,
  theme,
  editor,
  storeUrl,
  settle,
  onReplaced,
  onPublished,
  onShow,
}: {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly theme: ThemeInstance;
  readonly editor: EditorStore;
  readonly storeUrl: string;
  readonly settle: () => Promise<void>;
  readonly onReplaced: (theme: ThemeInstance) => void;
  readonly onPublished: () => void;
  readonly onShow: (target: PreviewTarget | null) => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const dirty = useStore(editor, isDirty);
  const [dialog, setDialog] = useState<'publish' | 'history' | 'share' | 'discard' | null>(null);
  const close = () => {
    setDialog(null);
  };
  const editable = can(store, 'themes:write');
  const changed = theme.hasUnpublishedChanges || dirty;
  const discard = useMutation({
    mutationFn: async () => {
      // What is on its way arrives first, so that it does not come after.
      await settle();
      const params = { storeId: store.id, themeId: theme.id };
      try {
        return await api.discardThemeChanges({ params });
      } catch (error) {
        // None of the changes here ever got there: giving them up is all there is to do.
        if (problemMeta(error, 'reason') === 'nothing_to_discard') return api.getTheme({ params });
        throw error;
      }
    },
    meta: { failures: 'local' },
    onSuccess: (instance) => {
      close();
      toast({ title: t('discarded'), tone: 'success' });
      onReplaced(instance);
    },
    onError: (error) => {
      close();
      toast({ title: t('discardFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  /** Opens a dialog that is about what the API has, once it has everything. */
  const openSaved = async (kind: 'publish' | 'history') => {
    await settle();
    if (isDirty(editor.getState())) {
      toast({
        title: t('publishUnsaved'),
        description: t('publishUnsavedDescription'),
        tone: 'danger',
      });
      return;
    }
    setDialog(kind);
  };
  return (
    <>
      {can(store, 'themes:publish') ? (
        <Button
          disabled={theme.role === 'published' && !changed}
          onClick={() => void openSaved('publish')}
        >
          {t('publish')}
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t('more')} title={t('more')}>
            <EllipsisIcon aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void openSaved('history')}>
            {t('history')}
          </DropdownMenuItem>
          {editable ? (
            <>
              <DropdownMenuItem
                onSelect={() => {
                  setDialog('share');
                }}
              >
                {t('share')}
              </DropdownMenuItem>
              <DropdownMenuItem
                // A draft is edited itself: it has no other state to go back to but its history.
                disabled={!theme.hasUnpublishedChanges && !(dirty && theme.role === 'published')}
                onSelect={() => {
                  setDialog('discard');
                }}
              >
                {t('discard')}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'publish' ? (
        <PublishDialog
          api={api}
          store={store}
          theme={theme}
          onClose={close}
          onPublished={onPublished}
          onShow={onShow}
        />
      ) : null}
      {dialog === 'history' ? (
        <HistoryDialog
          api={api}
          store={store}
          theme={theme}
          editable={editable}
          onRestored={onReplaced}
          onClose={close}
        />
      ) : null}
      {dialog === 'share' ? (
        <ShareDialog api={api} store={store} theme={theme} storeUrl={storeUrl} onClose={close} />
      ) : null}
      <ConfirmDialog
        open={dialog === 'discard'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={t('discardTitle')}
        description={t('discardDescription', { name: theme.name })}
        confirmLabel={t('discardConfirm')}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        pending={discard.isPending}
        onConfirm={() => {
          discard.mutate();
        }}
      />
    </>
  );
}

/** Changes that could not be saved: try again, or give them up when that cannot help. */
function SavingFailures({
  failures,
  retry,
  reload,
}: Pick<Saving, 'failures' | 'retry' | 'reload'>): JSX.Element {
  const t = useTranslations('admin.editor');
  const describeFailure = useDescribeFailure();
  const toast = useToast();
  const placeOf = usePlaceNames();
  const partName = (part: string) => placeOf(part === THEME_SETTINGS ? null : part);
  return (
    <div className="flex flex-col gap-2 not-empty:mb-4">
      {Object.entries(failures).map(([part, error]) => {
        const code = problemCodeOf(error);
        const conflict = code === 'version_conflict';
        const hopeless = conflict || code === 'validation_error';
        return (
          <Banner
            key={part}
            tone="danger"
            title={t(conflict ? 'changedElsewhere' : 'notSaved', { part: partName(part) })}
            description={conflict ? t('changedElsewhereDescription') : describeFailure(error)}
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  if (!hopeless) {
                    retry(part);
                    return;
                  }
                  reload(part).catch((failure: unknown) => {
                    toast({
                      title: t('reloadFailed'),
                      description: describeFailure(failure),
                      tone: 'danger',
                    });
                  });
                }}
              >
                {t(hopeless ? 'loadSaved' : 'saveAgain')}
              </Button>
            }
          />
        );
      })}
    </div>
  );
}

function PaneToggle({
  pane,
  open,
  onChange,
  label,
}: {
  readonly pane: 'structure' | 'inspector';
  readonly open: 'structure' | 'inspector' | null;
  readonly onChange: (pane: 'structure' | 'inspector' | null) => void;
  readonly label: string;
}): JSX.Element {
  const Icon = pane === 'structure' ? ListTreeIcon : PanelRightIcon;
  return (
    <Button
      variant="secondary"
      size="icon"
      className="lg:hidden"
      aria-expanded={open === pane}
      aria-controls={`editor-${pane}`}
      aria-label={label}
      title={label}
      onClick={() => {
        onChange(open === pane ? null : pane);
      }}
    >
      <Icon aria-hidden className={pane === 'inspector' ? 'rtl:-scale-x-100' : undefined} />
    </Button>
  );
}
