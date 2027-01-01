// The platform's theme catalog as cards (THM-001; P5.8.4): what each theme is for, the colors of its
// looks, and a live demo with a sample store. The catalog screen adds a theme to the library from
// here, and a new store chooses its first one (P5.9.2).
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '@sb/ui';
import { THEME_DEMO_TEMPLATES } from '@sb/theme-sdk/document';
import { useQuery } from '@tanstack/react-query';
import { type JSX, type ReactNode, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { type AdminApi, type Answer, themeCatalogQuery } from '../api.ts';
import { env, storefrontUrl } from '../env.ts';
import { ListFailed } from '../lists/list-failed.tsx';
import { ThemePicture } from './theme-picture.tsx';

export type CatalogTheme = Answer<'getThemeCatalog'>['data'][number];

type DemoPage = (typeof THEME_DEMO_TEMPLATES)[number];

/** Widths a demo is looked at in; the first fills the dialog. */
const DEVICES = ['wide', 'phone'] as const;
type Device = (typeof DEVICES)[number];

/** Where the storefront shows a theme with its sample store: on the stores' domain itself. */
function demoAddress(theme: CatalogTheme, style: string, page: DemoPage): string {
  const path = `/demo/${theme.slug}/en/${style}/${page}`;
  return new URL(path, storefrontUrl(env.VITE_STORES_DOMAIN)).href;
}

export function ThemeCards({
  api,
  storeId,
  action,
}: {
  readonly api: AdminApi;
  readonly storeId: string;
  /** What is done with a theme, on its card and under its demo. */
  readonly action: (theme: CatalogTheme) => ReactNode;
}): JSX.Element {
  const t = useTranslations('admin.themes.catalog');
  const locale = useLocale();
  const catalog = useQuery(themeCatalogQuery(api, storeId, locale));
  const [demo, setDemo] = useState<CatalogTheme | null>(null);
  if (catalog.isPending) {
    return (
      <LoadingState label={t('loading')}>
        <div className="grid gap-4 md:grid-cols-3">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      </LoadingState>
    );
  }
  if (catalog.isError) {
    return <ListFailed error={catalog.error} retry={() => void catalog.refetch()} />;
  }
  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {catalog.data.data.map((theme) => (
          <li key={theme.id}>
            <article
              aria-labelledby={`theme-${theme.id}`}
              className="flex h-full flex-col gap-3 rounded-lg border border-border bg-surface-raised shadow-sm p-4"
            >
              <ThemePicture theme={theme} />
              <Looks theme={theme} />
              <h2 id={`theme-${theme.id}`} className="text-base font-semibold">
                {theme.name}
              </h2>
              <p className="flex-1 text-sm text-fg-muted">{theme.description}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  aria-label={t('demoOf', { name: theme.name })}
                  onClick={() => {
                    setDemo(theme);
                  }}
                >
                  {t('demo')}
                </Button>
                {action(theme)}
              </div>
            </article>
          </li>
        ))}
      </ul>
      {demo === null ? null : (
        <DemoDialog
          theme={demo}
          action={action(demo)}
          onClose={() => {
            setDemo(null);
          }}
        />
      )}
    </>
  );
}

/** The colors of each look a theme offers, for the eye alone: the demo names them. */
function Looks({ theme }: { readonly theme: CatalogTheme }): JSX.Element {
  return (
    <div aria-hidden className="flex flex-col overflow-hidden rounded-md border border-border">
      {theme.styles.map(({ slug, colors }) => (
        <span key={slug} className="flex">
          {[...new Set(colors)].map((color) => (
            <span key={color} className="h-3 flex-1" style={{ backgroundColor: color }} />
          ))}
        </span>
      ))}
    </div>
  );
}

function DemoDialog({
  theme,
  action,
  onClose,
}: {
  readonly theme: CatalogTheme;
  readonly action: ReactNode;
  readonly onClose: () => void;
}): JSX.Element {
  const t = useTranslations('admin.themes.catalog');
  const tDialog = useTranslations('ui.dialog');
  const [style, setStyle] = useState(theme.styles[0]?.slug ?? 'default');
  const [page, setPage] = useState<DemoPage>('index');
  const [device, setDevice] = useState<Device>('wide');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        closeLabel={tDialog('close')}
        className="flex h-[90vh] w-[min(95vw,90rem)] max-w-none flex-col"
      >
        <DialogHeader>
          <DialogTitle>{theme.name}</DialogTitle>
          <DialogDescription>{t('demoDescription')}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Choice
            label={t('look')}
            value={style}
            options={theme.styles.map(({ slug, name }) => ({ value: slug, label: name }))}
            onChange={setStyle}
          />
          <Choice
            label={t('page')}
            value={page}
            options={THEME_DEMO_TEMPLATES.map((value) => ({ value, label: t(`pages.${value}`) }))}
            onChange={setPage}
          />
          <Choice
            label={t('device')}
            value={device}
            options={DEVICES.map((value) => ({ value, label: t(`devices.${value}`) }))}
            onChange={setDevice}
          />
        </div>
        <div className="flex min-h-0 flex-1 justify-center rounded-md border border-border bg-surface-sunken">
          <iframe
            title={t('demoFrame', { name: theme.name })}
            src={demoAddress(theme, style, page)}
            // A page of the platform's own on the stores' domain, another origin than the admin's:
            // its scripts show the sample cart.
            // eslint-disable-next-line @eslint-react/dom-no-unsafe-iframe-sandbox
            sandbox="allow-scripts allow-same-origin"
            className="h-full w-full border-0 bg-white"
            style={device === 'phone' ? { maxWidth: '24rem' } : {}}
          />
        </div>
        <DialogFooter>{action}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
}): JSX.Element {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const chosen = options.find((option) => option.value === next);
        if (chosen !== undefined) onChange(chosen.value);
      }}
    >
      <SelectTrigger aria-label={label} className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
