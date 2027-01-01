// Making and deleting alternate templates (THM-010; P5.6.3): a new one begins as the template in the
// preview and is shown there at once, with the page that is open. What uses it is chosen on each
// product, collection, page, blog or article.
import { TEMPLATE_SUFFIX_PATTERN } from '@sb/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  useToast,
} from '@sb/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type AdminApi, themeTemplatesQuery } from '../api.ts';
import { problemCodeOf, useDescribeFailure } from '../errors.ts';
import type { AlternateType } from './preview-template.ts';

export interface AlternateTemplatesProps {
  readonly api: AdminApi;
  readonly storeId: string;
  readonly themeId: string;
  readonly type: AlternateType;
  /** The template in the preview. */
  readonly template: string;
  readonly nameOf: (template: string) => string;
  /** Shows a template with the page that is open. */
  readonly onShow: (template: string) => void;
}

const NAME_MAX = 40;

export function AlternateTemplates(props: AlternateTemplatesProps): JSX.Element {
  const { template } = props;
  const t = useTranslations('admin.editor.alternates');
  const tDialog = useTranslations('ui.dialog');
  const [adding, setAdding] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('add')}
        title={t('add')}
        onClick={() => {
          setAdding(true);
        }}
      >
        <PlusIcon aria-hidden />
      </Button>
      {template.includes('.') ? <DeleteTemplate {...props} /> : null}
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent closeLabel={tDialog('close')}>
          {adding ? (
            <AddTemplate
              {...props}
              onDone={() => {
                setAdding(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AddTemplate({
  api,
  storeId,
  themeId,
  type,
  template,
  nameOf,
  onShow,
  onDone,
}: AlternateTemplatesProps & { readonly onDone: () => void }): JSX.Element {
  const t = useTranslations('admin.editor.alternates');
  const id = useId();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: (suffix: string) =>
      api.createThemeTemplate({
        params: { storeId, themeId },
        body: { type, name: suffix, copyOf: template },
      }),
    meta: { failures: 'local' },
    onSuccess: async ({ key }) => {
      await queryClient.invalidateQueries({
        queryKey: themeTemplatesQuery(api, storeId, themeId).queryKey,
      });
      onDone();
      onShow(key);
    },
    onError: (error) => {
      setProblem(problemCodeOf(error) === 'conflict' ? t('taken') : describeFailure(error));
    },
  });
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        // "Wide layout" is `wide-layout`.
        const suffix = name.trim().toLowerCase().replaceAll(/\s+/g, '-');
        if (suffix.length > NAME_MAX || !TEMPLATE_SUFFIX_PATTERN.test(suffix)) {
          setProblem(t('invalid', { maximum: NAME_MAX }));
          return;
        }
        add.mutate(suffix);
      }}
    >
      <DialogHeader>
        <DialogTitle>{t('addTitle')}</DialogTitle>
        <DialogDescription>{t('addDescription', { template: nameOf(template) })}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{t('name')}</Label>
        <Input
          id={id}
          value={name}
          autoComplete="off"
          aria-invalid={problem === null ? undefined : true}
          aria-describedby={`${id}-note`}
          onChange={(event) => {
            setName(event.target.value);
            setProblem(null);
          }}
        />
        <p
          id={`${id}-note`}
          aria-live="polite"
          className={problem === null ? 'text-sm text-fg-muted' : 'text-sm text-danger'}
        >
          {problem ?? t('nameHelp')}
        </p>
      </div>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onDone}>
          {t('cancel')}
        </Button>
        <Button type="submit" disabled={add.isPending}>
          {t('create')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DeleteTemplate({
  api,
  storeId,
  themeId,
  type,
  template,
  nameOf,
  onShow,
}: AlternateTemplatesProps): JSX.Element {
  const t = useTranslations('admin.editor.alternates');
  const tDialog = useTranslations('ui.dialog');
  const toast = useToast();
  const queryClient = useQueryClient();
  const describeFailure = useDescribeFailure();
  const [asking, setAsking] = useState(false);
  const remove = useMutation({
    mutationFn: async () => {
      const params = { storeId, themeId, key: template };
      // As it is now, with what was saved a moment ago.
      const { version } = await api.getThemeTemplate({ params });
      await api.deleteThemeTemplate({ params, expectedVersion: version });
    },
    meta: { failures: 'local' },
    onSuccess: async () => {
      setAsking(false);
      onShow(type);
      await queryClient.invalidateQueries({
        queryKey: themeTemplatesQuery(api, storeId, themeId).queryKey,
      });
    },
    onError: (error) => {
      setAsking(false);
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <>
      <Button
        variant="danger-ghost"
        size="icon"
        aria-label={t('delete')}
        title={t('delete')}
        onClick={() => {
          setAsking(true);
        }}
      >
        <Trash2Icon aria-hidden />
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('deleteTitle', { template: nameOf(template) })}
        description={t('deleteDescription')}
        confirmLabel={t('deleteConfirm')}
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
