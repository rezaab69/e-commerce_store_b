// The visual editor (UX §6.2; storefront §12; P5-WP1): the structure at the inline start, the
// store itself in the middle and the inspector at the inline end. On narrow screens the two side
// panes open over the preview. The structure (P5-WP2) and the settings (P5-WP3) can be changed: each
// change is saved to the working copy, and the preview is then rendered again.
import { type JsonPatchBody, ManifestSettings, ManifestStructure } from '@sb/contracts';
import type { EditorMessage, PreviewMessage, PreviewTarget } from '@sb/contracts/editor-bridge';
import type { IdGenerator, JsonPatch } from '@sb/core';
import type { Messages } from '@sb/i18n';
import {
  Badge,
  Banner,
  Button,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  useToast,
} from '@sb/ui';
import { type QueryClient, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ArrowLeftIcon,
  ListTreeIcon,
  MonitorIcon,
  PanelRightIcon,
  RefreshCwIcon,
  SmartphoneIcon,
  TabletIcon,
} from 'lucide-react';
import { type JSX, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  type AdminApi,
  type MeStore,
  storeQuery,
  themeManifestQuery,
  themePreviewQuery,
  themeQuery,
  themeSettingsQuery,
  themesQuery,
  themeTemplateQuery,
} from '../api.ts';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { storefrontUrl } from '../env.ts';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { can } from '../shell/navigation.ts';
import {
  createEditorStore,
  type EditorStore,
  FOOTER_GROUP,
  HEADER_GROUP,
  isDirty,
  THEME_SETTINGS,
} from './document-store.ts';
import { type Device, DEVICES, type Zoom, ZOOMS } from './frame-layout.ts';
import { Inspector } from './inspector.tsx';
import { PreviewFrame, type PreviewHandle } from './preview-frame.tsx';
import { createSaver } from './saver.ts';
import type { ThemeText } from './structure.ts';
import { StructureTree } from './structure-tree.tsx';
import { TemplateSwitcher } from './template-switcher.tsx';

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
  const locale = useLocale();
  const theme = useQuery(themeQuery(api, store.id, themeId));
  const answer = useQuery(themeManifestQuery(api, store.id, themeId, locale));
  const details = useQuery(storeQuery(api, store.id));
  const session = useQuery(themePreviewQuery(api, store.id, themeId));
  const text = useMemo((): ThemeText | null | undefined => {
    if (answer.data === undefined) return undefined;
    const { manifest: raw, messages } = answer.data;
    const manifest = ManifestStructure.safeParse(raw);
    const theme = ManifestSettings.safeParse(raw);
    return manifest.success && theme.success
      ? { manifest: manifest.data, theme: theme.data, messages }
      : null;
  }, [answer.data]);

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
      api={api}
      store={store}
      themeId={themeId}
      ids={ids}
      name={theme.data.name}
      role={theme.data.role}
      text={text}
      storeUrl={storefrontUrl(details.data.primaryDomain)}
      token={session.data.token}
      renewSession={() => void session.refetch()}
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

/** The message that names each template type. */
const TEMPLATE_NAMES: Readonly<
  Record<string, keyof Messages['admin']['editor']['templates'] | undefined>
> = {
  index: 'index',
  product: 'product',
  'list-collections': 'listCollections',
  collection: 'collection',
  search: 'search',
  page: 'page',
  blog: 'blog',
  article: 'article',
  policy: 'policy',
  cart: 'cart',
  password: 'password',
  '404': 'notFound',
};

function useTemplateNames(): (template: string) => string {
  const t = useTranslations('admin.editor');
  return (template) => {
    const [type = '', alternate] = template.split('.');
    const key = TEMPLATE_NAMES[type];
    // A type this version of the admin does not know keeps its own name.
    const name = key === undefined ? type : t(`templates.${key}`);
    return alternate === undefined ? name : t('alternate', { type: name, name: alternate });
  };
}

function Editor({
  api,
  store,
  themeId,
  ids,
  name,
  role,
  text,
  storeUrl,
  token,
  renewSession,
}: EditorProps & {
  readonly name: string;
  readonly role: 'published' | 'draft';
  readonly text: ThemeText;
  readonly storeUrl: string;
  readonly token: string;
  readonly renewSession: () => void;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const [editor] = useState(createEditorStore);
  const page = useStore(editor, (state) => state.page);
  const selection = useStore(editor, (state) => state.selection);
  const templates = useTemplates({ api, store, themeId }, editor, page.template);
  const settings = useThemeSettings({ api, store, themeId }, editor);
  const pages = useStore(editor, (state) => state.pages);
  const nameOf = useTemplateNames();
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
  const select = useCallback(
    (target: PreviewTarget | null) => {
      editor.getState().select(target);
      send({ type: 'select', target });
    },
    [editor, send],
  );
  const nextId = useCallback(() => ids.next(), [ids]);
  const onMessage = (message: PreviewMessage) => {
    const state = editor.getState();
    if (message.type === 'selected') {
      state.select(message.target);
      return;
    }
    if (message.type === 'section-error') {
      setFailing(message.targets);
      return;
    }
    if (message.type === 'ready') setFailing([]);
    state.show({ path: message.path, template: message.template });
    send({ type: 'select', target: editor.getState().selection });
  };

  const selectedPart = selection?.template ?? THEME_SETTINGS;

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-2 py-2">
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
          onOpen={(path) => {
            previewRef.current?.send({ type: 'navigate', path });
          }}
        />
        <div className="ms-auto flex flex-wrap items-center gap-2">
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
        </div>
      </header>
      <UnsavedGuard editor={editor} />
      <div className="relative flex min-h-0 flex-1">
        <nav
          id="editor-structure"
          aria-label={t('structure')}
          data-open={pane === 'structure'}
          className="hidden w-64 shrink-0 overflow-y-auto border-e border-border bg-surface p-2 data-[open=true]:absolute data-[open=true]:inset-y-0 data-[open=true]:start-0 data-[open=true]:z-10 data-[open=true]:block data-[open=true]:shadow-lg lg:static! lg:block lg:shadow-none!"
        >
          <SavingFailures nameOf={nameOf} {...saving} />
          {templates.error === null ? (
            <StructureTree
              editor={editor}
              template={page.template}
              templateName={nameOf(page.template)}
              text={text}
              selection={selection}
              failing={failing}
              onSelect={select}
              editable={can(store, 'themes:write')}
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
          />
        </main>
        <aside
          id="editor-inspector"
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
              editable={can(store, 'themes:write')}
              canUpload={can(store, 'media:write')}
              send={send}
            />
          )}
        </aside>
      </div>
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
}

/** The API's calls for the parts of the working copy: the theme's settings, or a template. */
function partsOf({ api, store, themeId }: Omit<EditorProps, 'ids'>, queryClient: QueryClient) {
  const params = { storeId: store.id, themeId };
  return {
    save: async (part: string, expectedVersion: number, patch: JsonPatch): Promise<number> => {
      const body = { patch: patch as JsonPatchBody };
      if (part === THEME_SETTINGS) {
        const answer = await api.patchThemeSettings({ params, expectedVersion, body });
        const { queryKey } = themeSettingsQuery(api, store.id, themeId);
        queryClient.setQueryData(queryKey, answer);
        return answer.version;
      }
      const answer = await api.patchThemeTemplate({
        params: { ...params, key: part },
        expectedVersion,
        body,
      });
      const { queryKey } = themeTemplateQuery(api, store.id, themeId, part);
      queryClient.setQueryData(queryKey, answer);
      return answer.version;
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
  const queryClient = useQueryClient();
  const saved = useEffectEvent(onSaved);
  const parts = partsOf({ api, store, themeId }, queryClient);
  const [saver] = useState(() =>
    createSaver({
      editor,
      save: parts.save,
      refused: (error) => problemCodeOf(error) === 'validation_error',
    }),
  );
  useEffect(
    () =>
      saver.start(() => {
        saved();
        // The themes screen says whether there is something to publish.
        for (const { queryKey } of [
          themeQuery(api, store.id, themeId),
          themesQuery(api, store.id),
        ]) {
          void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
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
  };
}

/** Changes that could not be saved: try again, or give them up when that cannot help. */
function SavingFailures({
  failures,
  nameOf,
  retry,
  reload,
}: Saving & {
  readonly nameOf: (template: string) => string;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const describeFailure = useDescribeFailure();
  const toast = useToast();
  const partName = (part: string) =>
    part === HEADER_GROUP
      ? t('headerGroup')
      : part === FOOTER_GROUP
        ? t('footerGroup')
        : part === THEME_SETTINGS
          ? t('themeSettings')
          : nameOf(part);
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
