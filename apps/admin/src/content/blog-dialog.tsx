// Makes a blog, or changes its title, address, template and search listing (CNT-003).
import { ApiError } from '@sb/api-client';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Form,
  TextareaField,
  TextField,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';

import type { AdminApi, Blog, MeStore } from '../api.ts';
import { useDescribeError, useDescribeFailure } from '../errors.ts';
import {
  suffixOf,
  type TemplateChoice,
  templateChoiceOf,
  TemplateField,
} from '../themes/template-field.tsx';

interface BlogValues {
  readonly title: string;
  readonly handle: string;
  readonly template: TemplateChoice;
  readonly seoTitle: string;
  readonly seoDescription: string;
}

const FORM_ID = 'blog-form';

export interface BlogDialogProps {
  readonly api: AdminApi;
  readonly store: MeStore;
  /** `null` for a new blog. */
  readonly blog: Blog | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved: (blog: Blog) => void;
}

export function BlogDialog(props: BlogDialogProps): JSX.Element {
  const tDialog = useTranslations('ui.dialog');
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent closeLabel={tDialog('close')}>
        {props.open ? <BlogForm {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function BlogForm({ api, store, blog, onOpenChange, onSaved }: BlogDialogProps): JSX.Element {
  const t = useTranslations('admin.blogs.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeError = useDescribeError('admin.documents.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<BlogValues>({
    defaultValues: {
      title: blog?.title ?? '',
      handle: blog?.handle ?? '',
      template: templateChoiceOf(blog?.templateSuffix ?? null),
      seoTitle: blog?.seo.title ?? '',
      seoDescription: blog?.seo.description ?? '',
    },
  });
  const save = useMutation({
    mutationFn: ({ title, handle, template, seoTitle, seoDescription }: BlogValues) => {
      const body = {
        title: title.trim(),
        ...(handle.trim() === '' ? {} : { handle: handle.trim() }),
        templateSuffix: suffixOf(template),
        seo: { title: seoTitle.trim() || null, description: seoDescription.trim() || null },
      };
      const params = { storeId: store.id };
      return blog === null
        ? api.createBlog({ params, body })
        : api.updateBlog({
            params: { ...params, blogId: blog.id },
            body,
            expectedVersion: blog.version,
          });
    },
    meta: { failures: 'local' },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'blogs'] });
      toast({ title: t(blog === null ? 'created' : 'saved'), tone: 'success' });
      onOpenChange(false);
      onSaved(saved);
    },
    onError: (error) => {
      const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
      const handle = issues.find(({ path }) => path === 'handle' || path === 'title');
      if (handle !== undefined) {
        const path = handle.path === 'title' ? 'title' : 'handle';
        form.setError(
          path,
          { type: handle.code, message: handle.message, types: { server: true } },
          { shouldFocus: true },
        );
        return;
      }
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t(blog === null ? 'newTitle' : 'editTitle')}</DialogTitle>
        <DialogDescription>{t('description')}</DialogDescription>
      </DialogHeader>
      <Form
        id={FORM_ID}
        form={form}
        describeError={describeError}
        className="flex flex-col gap-4"
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            if (values.title.trim() === '') {
              form.setError('title', { type: 'required' }, { shouldFocus: true });
              return;
            }
            save.mutate(values);
          })(event)
        }
      >
        <TextField name="title" label={t('fields.title')} autoComplete="off" />
        <TextField
          name="handle"
          label={t('fields.handle')}
          description={t(blog === null ? 'handleHelpNew' : 'handleHelp')}
          autoComplete="off"
          dir="auto"
        />
        <TemplateField
          api={api}
          store={store}
          type="blog"
          name="template"
          current={blog?.templateSuffix ?? null}
        />
        <TextField name="seoTitle" label={t('fields.seoTitle')} autoComplete="off" />
        <TextareaField name="seoDescription" label={t('fields.seoDescription')} rows={2} />
      </Form>
      <DialogFooter>
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            onOpenChange(false);
          }}
        >
          {t('cancel')}
        </Button>
        <Button type="submit" form={FORM_ID} disabled={save.isPending}>
          {t(blog === null ? 'create' : 'save')}
        </Button>
      </DialogFooter>
    </>
  );
}
