// The visual editor (UX §6.2; storefront §12; P5-WP1): the structure at the inline start, the
// store itself in the middle and the inspector at the inline end. On narrow screens the two side
// panes open over the preview. This package is its foundation: what is selected and shown, and
// the document store that later packages change through (P5-WP2 to P5-WP4).
import { ManifestStructure } from '@sb/contracts';
import type { PreviewMessage, PreviewTarget } from '@sb/contracts/editor-bridge';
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
} from '@sb/ui';
import { useQueries, useQuery } from '@tanstack/react-query';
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
import { type JSX, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  type AdminApi,
  type MeStore,
  storeQuery,
  themeManifestQuery,
  themePreviewQuery,
  themeQuery,
  themeTemplateQuery,
} from '../api.ts';
import { storefrontUrl } from '../env.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import {
  createEditorStore,
  type EditorStore,
  FOOTER_GROUP,
  HEADER_GROUP,
} from './document-store.ts';
import { type Device, DEVICES, type Zoom, ZOOMS } from './frame-layout.ts';
import { PreviewFrame, type PreviewHandle } from './preview-frame.tsx';
import { sameTarget, StructureTree, structureOf, type ThemeText } from './structure-tree.tsx';

const DEVICE_ICONS = { desktop: MonitorIcon, tablet: TabletIcon, mobile: SmartphoneIcon };

interface EditorProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly themeId: string;
}

export function ThemeEditor({ api, store, themeId }: EditorProps): JSX.Element {
  const t = useTranslations('admin.editor');
  const locale = useLocale();
  const theme = useQuery(themeQuery(api, store.id, themeId));
  const answer = useQuery(themeManifestQuery(api, store.id, themeId, locale));
  const details = useQuery(storeQuery(api, store.id));
  const session = useQuery(themePreviewQuery(api, store.id, themeId));
  const text = useMemo((): ThemeText | null | undefined => {
    if (answer.data === undefined) return undefined;
    const manifest = ManifestStructure.safeParse(answer.data.manifest);
    return manifest.success ? { manifest: manifest.data, messages: answer.data.messages } : null;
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
  { api, store, themeId }: EditorProps,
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

function useTemplateName(template: string): string {
  const t = useTranslations('admin.editor');
  const [type = '', alternate] = template.split('.');
  const key = TEMPLATE_NAMES[type];
  // A type this version of the admin does not know keeps its own name.
  const name = key === undefined ? type : t(`templates.${key}`);
  return alternate === undefined ? name : t('alternate', { type: name, name: alternate });
}

function Editor({
  api,
  store,
  themeId,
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
  const parts = useStore(editor, (state) => state.parts);
  const page = useStore(editor, (state) => state.page);
  const selection = useStore(editor, (state) => state.selection);
  const templates = useTemplates({ api, store, themeId }, editor, page.template);
  const templateName = useTemplateName(page.template);
  const previewRef = useRef<PreviewHandle>(null);
  const [start, setStart] = useState({ attempt: 0, path: '/' });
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

  const outline = (target: PreviewTarget | null) => {
    previewRef.current?.send({ type: 'select', target });
  };
  const select = (target: PreviewTarget | null) => {
    editor.getState().select(target);
    outline(target);
  };
  const onMessage = (message: PreviewMessage) => {
    const state = editor.getState();
    if (message.type === 'selected') {
      state.select(message.target);
      return;
    }
    state.show({ path: message.path, template: message.template });
    outline(editor.getState().selection);
  };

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
        <p className="text-sm text-fg-muted">{t('page', { template: templateName })}</p>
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
              previewRef.current?.send({ type: 'refresh' });
            }}
          >
            <RefreshCwIcon aria-hidden />
          </Button>
        </div>
      </header>
      <div className="relative flex min-h-0 flex-1">
        <nav
          id="editor-structure"
          aria-label={t('structure')}
          data-open={pane === 'structure'}
          className="hidden w-64 shrink-0 overflow-y-auto border-e border-border bg-surface p-2 data-[open=true]:absolute data-[open=true]:inset-y-0 data-[open=true]:start-0 data-[open=true]:z-10 data-[open=true]:block data-[open=true]:shadow-lg lg:static! lg:block lg:shadow-none!"
        >
          {templates.error === null ? (
            <StructureTree
              parts={parts}
              template={page.template}
              templateName={templateName}
              text={text}
              selection={selection}
              onSelect={select}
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
          className="hidden w-72 shrink-0 overflow-y-auto border-s border-border bg-surface p-4 data-[open=true]:absolute data-[open=true]:inset-y-0 data-[open=true]:end-0 data-[open=true]:z-10 data-[open=true]:block data-[open=true]:shadow-lg lg:static! lg:block lg:shadow-none!"
        >
          {selection === null ? (
            <ThemeInspector storeId={store.id} />
          ) : (
            <ElementInspector
              document={parts[selection.template]?.document}
              selection={selection}
              text={text}
            />
          )}
        </aside>
      </div>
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

/** The global settings, which have a screen of their own until the inspector does (P5-WP3). */
function ThemeInspector({ storeId }: { readonly storeId: string }): JSX.Element {
  const t = useTranslations('admin.editor');
  return (
    <div className="flex flex-col items-start gap-3">
      <h2 className="text-base font-semibold">{t('themeSettings')}</h2>
      <p className="text-sm text-fg-muted">{t('themeSettingsHint')}</p>
      <Button variant="secondary" asChild>
        <Link to="/stores/$storeId/online-store/themes" params={{ storeId }}>
          {t('openThemeSettings')}
        </Link>
      </Button>
    </div>
  );
}

function ElementInspector({
  document,
  selection,
  text,
}: {
  readonly document: unknown;
  readonly selection: PreviewTarget;
  readonly text: ThemeText;
}): JSX.Element {
  const t = useTranslations('admin.editor');
  const section = structureOf(selection.template, document, text)?.find(
    ({ target }) => target.sectionId === selection.sectionId,
  );
  const block = section?.blocks.find(({ target }) => sameTarget(target, selection));
  const element = selection.blockId === null ? section : block;
  if (section === undefined || element === undefined) {
    return <p className="text-sm text-fg-muted">{t('elementGone')}</p>;
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <div>
        <h2 className="text-base font-semibold">{element.name}</h2>
        <p className="text-sm text-fg-muted">
          {block === undefined ? t('sectionIn') : t('blockIn', { section: section.name })}
        </p>
      </div>
      {element.hidden ? <Badge>{t('hidden')}</Badge> : null}
      <p className="text-sm text-fg-muted">{t('notEditable')}</p>
    </div>
  );
}
