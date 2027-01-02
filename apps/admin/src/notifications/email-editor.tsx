// The editor of an email's words (NTF-002, P6.6.1): subject, heading and text in one language, with
// the variables of that email, beside what a shopper gets. The items, the totals and the button are
// the platform's and always there.
import { ApiError } from '@sb/api-client';
import {
  EMAIL_BODY_MAX_LENGTH,
  EMAIL_SUBJECT_MAX_LENGTH,
  EMAIL_TITLE_MAX_LENGTH,
  EmailTemplate as EmailTemplateSchema,
} from '@sb/contracts';
import {
  Banner,
  Button,
  ConfirmDialog,
  Form,
  Label,
  LoadingState,
  Page,
  PageHeader,
  SaveBar,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeftIcon } from 'lucide-react';
import { type JSX, useId, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useLocale, useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Answer,
  emailTemplateQuery,
  type MeStore,
  type NotificationType,
  notificationTemplatesQuery,
  storeQuery,
} from '../api.ts';
import { Section } from '../catalog/section.tsx';
import { RouteError } from '../components/route-states.tsx';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import {
  applyFieldIssues,
  messageKeyOf,
  problemCodeOf,
  statusOf,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';
import { useDebounced } from '../lists/use-debounced.ts';
import { LoadFailed } from '../settings/settings-page.tsx';
import { can } from '../shell/navigation.ts';
import { languageOptions } from '../stores/regional.ts';
import { EmailFrame } from './email-frame.tsx';

type EmailTemplate = Answer<'getEmailTemplate'>;

const FORM_ID = 'email-editor';
const FIELDS = ['subject', 'title', 'body'] as const;
type Field = (typeof FIELDS)[number];
type Words = Record<Field, string>;

const wordsOf = ({ subject, title, body }: EmailTemplate): Words => ({ subject, title, body });

interface EditorProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly type: NotificationType;
}

export function EmailEditor({
  language,
  onLanguage,
  ...props
}: EditorProps & {
  /** The store's own language while none is chosen. */
  readonly language: string | undefined;
  readonly onLanguage: (language: string) => void;
}): JSX.Element {
  const { api, store, type } = props;
  const t = useTranslations('admin.settings.notifications');
  const details = useQuery(storeQuery(api, store.id));
  const chosen = language ?? details.data?.defaultLocale;
  return (
    <Page width="editor" className="pb-24">
      <PageHeader
        title={t(`types.${messageKeyOf(type)}`)}
        description={can(store, 'settings:write') ? t('editor.description') : t('readOnly')}
        back={
          <Link
            to="/stores/$storeId/settings/notifications"
            params={{ storeId: store.id }}
            className="-ms-1 inline-flex w-fit items-center gap-1 text-sm text-fg-muted hover:text-fg"
          >
            <ChevronLeftIcon aria-hidden className="size-4 rtl:rotate-180" />
            {t('title')}
          </Link>
        }
        actions={
          chosen === undefined ? null : (
            <LanguageSelect {...props} language={chosen} onLanguage={onLanguage} />
          )
        }
      />
      {details.isError ? (
        <RouteError error={details.error} reset={() => void details.refetch()} />
      ) : chosen === undefined ? (
        <Loading />
      ) : (
        <TemplateLoader key={chosen} {...props} language={chosen} />
      )}
    </Page>
  );
}

function Loading(): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  return (
    <LoadingState label={t('loading')}>
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-64 w-full" />
    </LoadingState>
  );
}

function LanguageSelect({
  api,
  store,
  type,
  language,
  onLanguage,
}: EditorProps & {
  readonly language: string;
  readonly onLanguage: (language: string) => void;
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications.editor');
  const locale = useLocale();
  const id = useId();
  const templates = useQuery(notificationTemplatesQuery(api, store.id));
  const written = templates.data?.data.find((each) => each.type === type)?.customizedLocales ?? [];
  const known = languageOptions(locale);
  const names = new Intl.DisplayNames([locale], { type: 'language', fallback: 'code' });
  // Languages with words of their own that no list has, such as one with a region.
  const others = [...new Set([language, ...written])]
    .filter((code) => !known.some(({ value }) => value === code))
    .map((code) => ({ value: code, label: names.of(code) ?? code }));
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id}>{t('language')}</Label>
      <Select value={language} onValueChange={onLanguage}>
        <SelectTrigger id={id} className="w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[...others, ...known].map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {written.includes(value) ? t('customizedLanguage', { language: label }) : label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function TemplateLoader({
  language,
  ...props
}: EditorProps & { readonly language: string }): JSX.Element {
  const { api, store, type } = props;
  const template = useQuery(emailTemplateQuery(api, store.id, type, language));
  if (template.isError) {
    return <RouteError error={template.error} reset={() => void template.refetch()} />;
  }
  return template.isPending ? <Loading /> : <TemplateForm {...props} template={template.data} />;
}

function TemplateForm({
  api,
  store,
  type,
  template,
}: EditorProps & { readonly template: EmailTemplate }): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.settings.notifications.errors');
  const describeFailure = useDescribeFailure();
  const editable = can(store, 'settings:write');
  const { locale, variables } = template;
  const params = { storeId: store.id, type, locale };
  const [saved, setSaved] = useState(template);
  const [conflict, setConflict] = useState<EmailTemplate | null>(null);
  const [restoring, setRestoring] = useState(false);
  const form = useForm<Words>({ defaultValues: wordsOf(template) });
  const { isDirty } = form.formState;
  /** Where a variable goes: the field that was written in last, at its cursor. */
  const lastFieldRef = useRef<Field>('body');

  const take = async (answer: EmailTemplate): Promise<void> => {
    setConflict(null);
    setSaved(answer);
    form.reset(wordsOf(answer));
    queryClient.setQueryData(emailTemplateQuery(api, store.id, type, locale).queryKey, answer);
    await Promise.all(
      ['templates', 'preview'].map((part) =>
        queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'notifications', part] }),
      ),
    );
  };

  const save = useMutation({
    mutationFn: ({ words, expectedVersion }: { words: Words; expectedVersion: number }) =>
      api.replaceEmailTemplate({ params, body: words, expectedVersion }),
    meta: { failures: 'local' },
    onSuccess: async (answer) => {
      toast({ title: t('editor.saved'), tone: 'success' });
      await take(answer);
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const current = EmailTemplateSchema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      if (statusOf(error) === 422 && applyFieldIssues(error, form.setError, FIELDS).length === 0) {
        return;
      }
      toast({
        title: t('editor.saveFailed'),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });

  const restore = useMutation({
    mutationFn: () => api.restoreEmailTemplate({ params }),
    meta: { failures: 'local' },
    onSuccess: async (answer) => {
      setRestoring(false);
      toast({ title: t('editor.restored'), tone: 'success' });
      await take(answer);
    },
    onError: (error) => {
      setRestoring(false);
      toast({
        title: t('editor.restoreFailed'),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });

  const test = useMutation({
    mutationFn: () =>
      api.sendTestNotification({ params: { storeId: store.id, type }, query: { locale } }),
    meta: { failures: 'local' },
    onSuccess: ({ to }) => {
      toast({ title: t('testSent', { to }), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('testFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((words) => {
      save.mutate({ words, expectedVersion });
    });

  const insert = (variable: string): void => {
    const name = lastFieldRef.current;
    const element = document.getElementById(FORM_ID)?.querySelector(`[name="${name}"]`);
    const text = form.getValues(name);
    const typed = `{{${variable}}}`;
    const field =
      element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement
        ? element
        : null;
    const start = field?.selectionStart ?? text.length;
    const end = field?.selectionEnd ?? start;
    form.setValue(name, text.slice(0, start) + typed + text.slice(end), {
      shouldDirty: true,
      shouldValidate: form.formState.isSubmitted,
    });
    field?.focus();
    field?.setSelectionRange(start + typed.length, start + typed.length);
  };

  const remember = (name: Field) => () => {
    lastFieldRef.current = name;
  };

  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <UnsavedChanges when={isDirty && !save.isPending} />
      <div className="flex flex-col gap-6">
        {conflict === null ? null : (
          <Banner
            tone="warning"
            title={t('editor.conflictTitle')}
            description={t('editor.conflictDescription')}
            action={
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => void take(conflict)}>
                  {t('editor.conflictReload')}
                </Button>
                <Button onClick={() => void submit(conflict.version)()}>
                  {t('editor.conflictOverwrite')}
                </Button>
              </div>
            }
          />
        )}
        <Form
          id={FORM_ID}
          form={form}
          describeError={describeError}
          className="gap-6"
          onSubmit={(event) => void submit(saved.version)(event)}
        >
          <fieldset disabled={!editable || save.isPending} className="contents">
            <Section
              title={t('editor.words')}
              description={
                saved.isCustomized ? t('editor.customizedHelp') : t('editor.defaultHelp')
              }
            >
              <TextField
                name="subject"
                label={t('fields.subject')}
                dir="auto"
                maxLength={EMAIL_SUBJECT_MAX_LENGTH}
                onFocus={remember('subject')}
              />
              <TextField
                name="title"
                label={t('fields.title')}
                dir="auto"
                maxLength={EMAIL_TITLE_MAX_LENGTH}
                onFocus={remember('title')}
              />
              <TextareaField
                name="body"
                label={t('fields.body')}
                description={t('editor.bodyHelp')}
                dir="auto"
                rows={8}
                maxLength={EMAIL_BODY_MAX_LENGTH}
                onFocus={remember('body')}
              />
              {editable ? (
                <div className="flex flex-col gap-2">
                  <p className="text-sm font-medium" id={`${FORM_ID}-variables`}>
                    {t('editor.variables')}
                  </p>
                  <ul
                    aria-labelledby={`${FORM_ID}-variables`}
                    className="flex flex-wrap gap-2 text-sm"
                  >
                    {variables.map((variable) => (
                      <li key={variable}>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          aria-label={t('editor.insert', {
                            variable: t(`variables.${messageKeyOf(variable)}`),
                          })}
                          onClick={() => {
                            insert(variable);
                          }}
                        >
                          {t(`variables.${messageKeyOf(variable)}`)}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Section>
          </fieldset>
        </Form>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={isDirty || test.isPending}
              onClick={() => {
                test.mutate();
              }}
            >
              {t('sendTest')}
            </Button>
            {saved.isCustomized ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setRestoring(true);
                }}
              >
                {t('editor.restore')}
              </Button>
            ) : null}
            {isDirty ? <p className="text-sm text-fg-muted">{t('editor.saveBeforeTest')}</p> : null}
          </div>
        ) : null}
      </div>
      <Preview api={api} store={store} type={type} locale={locale} control={form.control} />
      <ConfirmDialog
        open={restoring}
        onOpenChange={setRestoring}
        title={t('editor.restoreTitle')}
        description={t('editor.restoreDescription')}
        cancelLabel={t('editor.cancel')}
        confirmLabel={t('editor.restore')}
        closeLabel={t('previewDialog.close')}
        tone="danger"
        pending={restore.isPending}
        onConfirm={() => {
          restore.mutate();
        }}
      />
      {editable ? (
        <SaveBar
          visible={isDirty}
          message={t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={t('save')}
          onDiscard={() => {
            form.reset();
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </div>
  );
}

/** What is written now, as it would be sent; the words that cannot be used keep the last one. */
function Preview({
  api,
  store,
  type,
  locale,
  control,
}: EditorProps & {
  readonly locale: string;
  readonly control: ReturnType<typeof useForm<Words>>['control'];
}): JSX.Element {
  const t = useTranslations('admin.settings.notifications');
  const written = useWatch({ control });
  const words = useDebounced(
    `${written.subject ?? ''}\u0000${written.title ?? ''}\u0000${written.body ?? ''}`,
    500,
  );
  const [subject = '', title = '', body = ''] = words.split('\u0000');
  const isWhole = [subject, title, body].every((text) => text.trim() !== '');
  const preview = useQuery({
    queryKey: ['stores', store.id, 'notifications', 'preview', type, locale, words],
    queryFn: ({ signal }) =>
      api.previewEmailTemplate(
        { params: { storeId: store.id, type, locale }, body: { subject, title, body } },
        { signal },
      ),
    enabled: isWhole,
    placeholderData: keepPreviousData,
    retry: false,
  });
  return (
    <Section title={t('preview')} description={t('previewDialog.description')}>
      {preview.data !== undefined ? <EmailFrame preview={preview.data} /> : null}
      {preview.isError ? (
        statusOf(preview.error) === 422 ? (
          <p className="text-sm text-fg-muted">{t('editor.previewRefused')}</p>
        ) : (
          <LoadFailed
            title={t('previewDialog.failed')}
            retryLabel={t('retry')}
            error={preview.error}
            retry={() => void preview.refetch()}
          />
        )
      ) : preview.data === undefined && isWhole ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-64 w-full" />
        </LoadingState>
      ) : null}
    </Section>
  );
}
