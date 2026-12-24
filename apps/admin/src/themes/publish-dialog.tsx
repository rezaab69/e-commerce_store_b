// Publishing a theme (UX §7, J3; P5.4.2): what shoppers will see change, asked of the API when the
// dialog opens, and then the publish. While anything in the theme is invalid the dialog says what,
// and where the editor opens it, leads there.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import {
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingState,
  Skeleton,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Answer,
  type MeStore,
  themeChangesQuery,
  type ThemeInstance,
  themeQuery,
} from '../api.ts';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import { labelOf } from './settings-values.ts';
import { useTemplateNames } from './template-names.ts';
import { type ThemeText, useThemeText } from './theme-text.ts';

type Changes = Answer<'getThemeChanges'>;
type Problem = Changes['problems'][number];

/** Where in the theme a problem is; `null` for the theme's own settings. */
function targetOf({ path }: Pick<Problem, 'path'>): PreviewTarget | null {
  const place = /^templates\.(.+?)\.sections\.([^.[]+)(?:\.blocks\.([^.[]+))?/.exec(path);
  const [, template, sectionId, blockId = null] = place ?? [];
  return template === undefined || sectionId === undefined
    ? null
    : { template, sectionId, blockId };
}

/** The template a problem is in; `null` for the theme's own settings. */
function templateOf({ path }: Problem): string | null {
  return /^templates\.((?:group\.)?[^.[]+)/.exec(path)?.[1] ?? null;
}

interface PublishDialogProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly theme: Pick<ThemeInstance, 'id' | 'name' | 'role'>;
  readonly onClose: () => void;
  readonly onPublished?: () => void;
  /** Shows an element of the theme, or its settings, to put them right. */
  readonly onShow?: (target: PreviewTarget | null) => void;
}

export function PublishDialog({
  api,
  store,
  theme,
  onClose,
  onPublished,
  onShow,
}: PublishDialogProps): JSX.Element {
  const t = useTranslations('admin.themes');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const changes = useQuery(themeChangesQuery(api, store.id, theme.id));
  const { text } = useThemeText(api, store.id, theme.id);
  const publish = useMutation({
    mutationFn: () => api.publishTheme({ params: { storeId: store.id, themeId: theme.id } }),
    meta: { failures: 'local' },
    onSuccess: async (instance) => {
      queryClient.setQueryData(themeQuery(api, store.id, theme.id).queryKey, instance);
      toast({
        title: theme.role === 'draft' ? t('publishedTheme', { name: theme.name }) : t('published'),
        description: t('publishedDescription'),
        tone: 'success',
      });
      onClose();
      onPublished?.();
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'themes'] });
    },
    onError: (error) => {
      // Someone made it invalid meanwhile: the dialog says how.
      if (problemCodeOf(error) === 'validation_error') {
        void changes.refetch();
        return;
      }
      toast({ title: t('publishFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const { data } = changes;
  const blocked = data !== undefined && data.problems.length > 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !publish.isPending) onClose();
      }}
    >
      <DialogContent closeLabel={tDialog('close')} role="alertdialog">
        <DialogHeader>
          <DialogTitle>
            {theme.role === 'draft'
              ? t('publishThemeTitle', { name: theme.name })
              : t('publishTitle')}
          </DialogTitle>
          <DialogDescription>
            {data === undefined || data.replaces === null
              ? t('publishDescription')
              : t('publishReplaces', { name: data.replaces.name })}
          </DialogDescription>
        </DialogHeader>
        {changes.isError && data === undefined ? (
          <Banner
            tone="danger"
            title={t('changesFailed')}
            description={describeFailure(changes.error)}
            action={
              <Button variant="secondary" onClick={() => void changes.refetch()}>
                {t('retry')}
              </Button>
            }
          />
        ) : data === undefined ? (
          <LoadingState label={t('changesLoading')}>
            <Skeleton className="h-16 w-full" />
          </LoadingState>
        ) : blocked ? (
          <Problems
            problems={data.problems}
            {...(onShow === undefined
              ? {}
              : {
                  onShow: (target: PreviewTarget | null) => {
                    onClose();
                    onShow(target);
                  },
                })}
          />
        ) : data.replaces === null && theme.role === 'published' ? (
          <Summary changes={data} text={text ?? null} />
        ) : null}
        <DialogFooter>
          <Button variant="secondary" disabled={publish.isPending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            disabled={data === undefined || blocked || publish.isPending}
            aria-busy={publish.isPending}
            onClick={() => {
              publish.mutate();
            }}
          >
            {t('publish')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Summary({
  changes: { settings, templates },
  text,
}: {
  readonly changes: Changes;
  readonly text: ThemeText | null;
}): JSX.Element {
  const t = useTranslations('admin.themes.changes');
  const locale = useLocale();
  const nameOf = usePlaceNames();
  const list = (names: readonly string[]) =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
  const named = (sections: Changes['templates'][number]['added']) =>
    list(
      sections.map(
        ({ type, name }) =>
          name ??
          (text === null
            ? type
            : labelOf(text.messages, text.manifest.sections[type]?.name ?? type)),
      ),
    );
  if (settings.length === 0 && templates.length === 0)
    return <p className="text-sm">{t('none')}</p>;
  return (
    <ul aria-label={t('title')} className="flex max-h-72 flex-col gap-3 overflow-y-auto text-sm">
      {settings.length === 0 ? null : (
        <li>
          <p className="font-medium">{nameOf(null)}</p>
          <p className="text-fg-muted">
            {list(
              settings.map((key) =>
                text === null
                  ? key
                  : labelOf(text.messages, text.theme.settings[key]?.label ?? key),
              ),
            )}
          </p>
        </li>
      )}
      {templates.map(({ key, added, removed, changed, reordered }) => (
        <li key={key}>
          <p className="font-medium">{nameOf(key)}</p>
          <ul className="text-fg-muted">
            {added.length === 0 ? null : <li>{t('added', { sections: named(added) })}</li>}
            {removed.length === 0 ? null : <li>{t('removed', { sections: named(removed) })}</li>}
            {changed.length === 0 ? null : <li>{t('changed', { sections: named(changed) })}</li>}
            {reordered ? <li>{t('reordered')}</li> : null}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/** What a template, a section group or, for `null`, the theme's own settings are called. */
export function usePlaceNames(): (part: string | null) => string {
  const t = useTranslations('admin.editor');
  const nameOf = useTemplateNames();
  return (part) => {
    if (part === null) return t('themeSettings');
    if (part === 'group.header') return t('headerGroup');
    return part === 'group.footer' ? t('footerGroup') : nameOf(part);
  };
}

function Problems({
  problems,
  onShow,
}: {
  readonly problems: readonly Problem[];
  readonly onShow?: (target: PreviewTarget | null) => void;
}): JSX.Element {
  const t = useTranslations('admin.themes');
  const nameOf = usePlaceNames();
  return (
    <div className="flex flex-col gap-3">
      <Banner tone="danger" title={t('invalid')} description={t('invalidDescription')} />
      <ul
        aria-label={t('invalid')}
        className="flex max-h-72 flex-col gap-2 overflow-y-auto text-sm"
      >
        {problems.map((problem) => {
          const template = templateOf(problem);
          const target = targetOf(problem);
          const place = nameOf(template);
          return (
            <li key={`${problem.path} ${problem.code}`} className="flex items-start gap-2">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{place}</span>{' '}
                <span className="break-words text-fg-muted">
                  {problem.path
                    .split('.')
                    .slice(template === null ? 1 : 2)
                    .join('.')}
                  : {problem.message}
                </span>
              </span>
              {onShow === undefined || (template !== null && target === null) ? null : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    onShow(target);
                  }}
                >
                  {t('showProblem')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
