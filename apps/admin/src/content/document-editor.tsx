// The editor of a page (CNT-002) and of an article (CNT-003): the text, when shoppers see it, the
// template that shows it, and what search engines are told. An article has its author, tags, picture
// and a few words for lists besides.
import { ApiError } from '@sb/api-client';
import { Article as ArticleSchema, Page as PageSchema } from '@sb/contracts';
import {
  Banner,
  Button,
  CheckboxField,
  ConfirmDialog,
  Form,
  Page,
  PageHeader,
  SaveBar,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { RichTextEditor } from '@sb/ui/rich-text';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Trash2Icon } from 'lucide-react';
import { type JSX, type ReactNode, useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import {
  type AdminApi,
  type Article,
  articleQuery,
  type MeStore,
  type Page as PageDocument,
  pageQuery,
} from '../api.ts';
import { ImageSection } from '../catalog/image-section.tsx';
import { useRichTextLabels } from '../catalog/rich-text-labels.ts';
import { Section } from '../catalog/section.tsx';
import { UnsavedChanges } from '../components/unsaved-changes.tsx';
import { problemCodeOf, useDescribeError, useDescribeFailure } from '../errors.ts';
import { can } from '../shell/navigation.ts';
import { TemplateField } from '../themes/template-field.tsx';
import {
  articleFields,
  documentFieldOf,
  type DocumentValues,
  documentValues,
  pageBody,
} from './document-form.ts';
import { TagsField } from '../components/tags-field.tsx';
import { DateField } from '../components/date-input.tsx';

const FORM_ID = 'document-editor';

export type DocumentEditorProps = {
  readonly api: AdminApi;
  readonly store: MeStore;
  readonly timeZone: string;
  /** The way back to the list. */
  readonly back: ReactNode;
} & (
  | { readonly kind: 'page'; readonly document: PageDocument | null }
  | { readonly kind: 'article'; readonly blogId: string; readonly document: Article | null }
);

export function DocumentEditor(props: DocumentEditorProps): JSX.Element {
  const { api, store, kind, document, timeZone, back } = props;
  const t = useTranslations('admin.documents');
  const toast = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const describeError = useDescribeError('admin.documents.errors');
  const describeFailure = useDescribeFailure();
  const richTextLabels = useRichTextLabels();
  const editable = can(store, 'content:write');
  const [version, setVersion] = useState(document?.version ?? 0);
  const [conflict, setConflict] = useState<PageDocument | Article | null>(null);
  const [image, setImage] = useState(
    document !== null && 'image' in document ? document.image : null,
  );
  const initial = useMemo(() => documentValues(document, timeZone), [document, timeZone]);
  const form = useForm<DocumentValues>({ defaultValues: initial });
  const { isDirty } = form.formState;
  const [title, visible] = useWatch({ control: form.control, name: ['title', 'visible'] });
  const storeId = store.id;
  const listKey =
    props.kind === 'page'
      ? ['stores', storeId, 'pages', 'list']
      : ['stores', storeId, 'blogs', props.blogId, 'articles', 'list'];

  const leave = () => {
    // Leaving is what was asked for; the changes were saved or given up.
    const options = { ignoreBlocker: true, replace: true } as const;
    if (props.kind === 'page') {
      void navigate({ ...options, to: '/stores/$storeId/content/pages', params: { storeId } });
    } else {
      const { blogId } = props;
      void navigate({
        ...options,
        to: '/stores/$storeId/content/blogs/$blogId',
        params: { storeId, blogId },
      });
    }
  };

  const save = useMutation({
    mutationFn: async ({
      values,
      expectedVersion,
    }: {
      readonly values: DocumentValues;
      readonly expectedVersion: number;
    }): Promise<PageDocument | Article> => {
      const request = pageBody(values, { kept: document?.publishedAt ?? null, timeZone });
      if (!request.ok) throw new Error('The form was checked before saving');
      const { body } = request;
      if (props.kind === 'page') {
        return props.document === null
          ? api.createPage({ params: { storeId }, body })
          : api.updatePage({
              params: { storeId, pageId: props.document.id },
              body,
              expectedVersion,
            });
      }
      const params = { storeId, blogId: props.blogId };
      const whole = { ...body, ...articleFields(values) };
      return props.document === null
        ? api.createArticle({ params, body: whole })
        : api.updateArticle({
            params: { ...params, articleId: props.document.id },
            body: whole,
            expectedVersion,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      setConflict(null);
      setVersion(saved.version);
      if ('blogId' in saved) {
        const { blogId, id: articleId } = saved;
        queryClient.setQueryData(articleQuery(api, storeId, { blogId, articleId }).queryKey, saved);
      } else {
        queryClient.setQueryData(pageQuery(api, storeId, saved.id).queryKey, saved);
      }
      await queryClient.invalidateQueries({ queryKey: listKey });
      toast({ title: t(document === null ? `${kind}.created` : `${kind}.saved`), tone: 'success' });
      form.reset(documentValues(saved, timeZone));
      if (document !== null) return;
      const options = { ignoreBlocker: true, replace: true } as const;
      if ('blogId' in saved) {
        void navigate({
          ...options,
          to: '/stores/$storeId/content/blogs/$blogId/articles/$articleId',
          params: { storeId, blogId: saved.blogId, articleId: saved.id },
        });
      } else {
        void navigate({
          ...options,
          to: '/stores/$storeId/content/pages/$pageId',
          params: { storeId, pageId: saved.id },
        });
      }
    },
    onError: (error) => {
      if (problemCodeOf(error) === 'version_conflict' && error instanceof ApiError) {
        const schema = kind === 'page' ? PageSchema : ArticleSchema;
        const current = schema.safeParse(error.current);
        if (current.success) {
          setConflict(current.data);
          return;
        }
      }
      const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
      const placed = issues.flatMap((issue) => {
        const path = documentFieldOf(issue.path);
        return path === null ? [] : [{ path, issue }];
      });
      placed.forEach(({ path, issue }, index) => {
        form.setError(
          path,
          { type: issue.code, message: issue.message, types: { server: true } },
          { shouldFocus: index === 0 },
        );
      });
      if (placed.length > 0 && placed.length === issues.length) return;
      toast({
        title: t(`${kind}.saveFailed`),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });

  const submit = (expectedVersion: number) =>
    form.handleSubmit((values) => {
      const request = pageBody(values, { kept: document?.publishedAt ?? null, timeZone });
      if (!request.ok) {
        request.issues.forEach(({ path, code }, index) => {
          form.setError(path, { type: code }, { shouldFocus: index === 0 });
        });
        return;
      }
      save.mutate({ values, expectedVersion });
    });

  return (
    <Page width="editor" className="pb-24">
      <UnsavedChanges when={isDirty && !save.isPending && !save.isSuccess} />
      <PageHeader
        title={title.trim() === '' ? (document?.title ?? t(`${kind}.newTitle`)) : title}
        back={back}
        actions={
          document === null || !editable ? null : (
            <DeleteDocument {...props} version={version} listKey={listKey} onDeleted={leave} />
          )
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
                  setVersion(conflict.version);
                  setImage('image' in conflict ? conflict.image : null);
                  form.reset(documentValues(conflict, timeZone));
                  setConflict(null);
                }}
              >
                {t('conflictReload')}
              </Button>
              <Button
                onClick={() => {
                  setVersion(conflict.version);
                  void submit(conflict.version)();
                  setConflict(null);
                }}
              >
                {t('conflictOverwrite')}
              </Button>
            </div>
          }
        />
      )}
      {editable ? null : <Banner title={t('readOnly')} />}
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
        onSubmit={(event) => void submit(version)(event)}
      >
        <fieldset disabled={!editable || save.isPending} className="contents">
          <div className="flex min-w-0 flex-col gap-6">
            <Section title={t('text')}>
              <TextField name="title" label={t('fields.title')} autoComplete="off" />
              <Controller
                control={form.control}
                name="bodyHtml"
                render={({ field }) => (
                  <RichTextEditor
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    label={t('fields.body')}
                    labels={richTextLabels}
                    disabled={!editable || save.isPending}
                  />
                )}
              />
              {kind === 'article' ? (
                <TextareaField
                  name="excerpt"
                  label={t('fields.excerpt')}
                  description={t('excerptHelp')}
                  rows={3}
                />
              ) : null}
            </Section>
            <Section title={t('seoTitle')} description={t('seoDescription')}>
              <TextField name="seoTitle" label={t('fields.seoTitle')} autoComplete="off" />
              <TextareaField name="seoDescription" label={t('fields.seoDescription')} rows={3} />
              <TextField
                name="handle"
                label={t('fields.handle')}
                description={t(document === null ? 'handleHelpNew' : 'handleHelp')}
                autoComplete="off"
                dir="auto"
              />
            </Section>
          </div>
          <div className="flex flex-col gap-6">
            <Section title={t('visibility')}>
              <CheckboxField name="visible" label={t('fields.visible')} />
              {visible ? (
                <DateField
                  name="publishAt"
                  withTime
                  label={t('fields.publishAt')}
                  description={t('publishAtHelp', { timeZone })}
                />
              ) : null}
            </Section>
            {kind === 'article' ? (
              <>
                <Section title={t('organization')}>
                  <TextField name="authorName" label={t('fields.authorName')} autoComplete="off" />
                  <TagsField name="tags" label={t('fields.tags')} description={t('tagsHelp')} />
                </Section>
                <ImageSection
                  api={api}
                  store={store}
                  image={image}
                  editable={editable}
                  onImage={(next) => {
                    setImage(next);
                    form.setValue('imageId', next?.id ?? null, { shouldDirty: true });
                  }}
                />
              </>
            ) : null}
            <Section title={t('template')}>
              <TemplateField
                api={api}
                store={store}
                type={kind}
                name="template"
                current={document?.templateSuffix ?? null}
              />
            </Section>
          </div>
        </fieldset>
      </Form>
      {editable ? (
        <SaveBar
          visible={isDirty || document === null}
          message={document === null ? t(`${kind}.unsavedNew`) : t('unsaved')}
          discardLabel={t('discard')}
          saveLabel={document === null ? t(`${kind}.create`) : t('save')}
          onDiscard={() => {
            form.reset(initial);
            setImage(document !== null && 'image' in document ? document.image : null);
            if (document === null) leave();
          }}
          form={FORM_ID}
          saving={save.isPending}
        />
      ) : null}
    </Page>
  );
}

function DeleteDocument({
  version,
  listKey,
  onDeleted,
  ...props
}: DocumentEditorProps & {
  readonly version: number;
  readonly listKey: readonly unknown[];
  readonly onDeleted: () => void;
}): JSX.Element {
  const { api, store, kind, document } = props;
  const t = useTranslations('admin.documents');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [open, setOpen] = useState(false);
  const title = document?.title ?? '';
  const remove = useMutation({
    mutationFn: () => {
      const id = document?.id ?? '';
      return props.kind === 'page'
        ? api.deletePage({ params: { storeId: store.id, pageId: id }, expectedVersion: version })
        : api.deleteArticle({
            params: { storeId: store.id, blogId: props.blogId, articleId: id },
            expectedVersion: version,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async () => {
      setOpen(false);
      toast({ title: t('deleted', { title }), tone: 'success' });
      await queryClient.invalidateQueries({ queryKey: listKey });
      onDeleted();
    },
    onError: (error) => {
      setOpen(false);
      toast({
        title: t(`${kind}.deleteFailed`),
        description: describeFailure(error),
        tone: 'danger',
      });
    },
  });
  return (
    <>
      <Button
        variant="danger-outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Trash2Icon aria-hidden />
        {t('delete')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('deleteTitle', { title })}
        description={t('deleteDescription')}
        confirmLabel={t(`${kind}.deleteConfirm`)}
        cancelLabel={t('cancel')}
        closeLabel={tDialog('close')}
        tone="danger"
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </>
  );
}
