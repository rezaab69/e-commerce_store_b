// The import wizard (P2.7.5; UX §4 "Products"): choose a CSV file, check it with a dry run that
// changes nothing, see what the import would do and why rows would fail, then import. The import
// runs in the background: the wizard hands over to the job list, which follows it.
import {
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  useToast,
} from '@sb/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouteContext } from '@tanstack/react-router';
import { type JSX, useId, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type BulkJob, bulkJobQuery, isBulkJobActive, type MeStore } from '../api.ts';
import { messageKeyOf, useDescribeFailure } from '../errors.ts';
import { IMPORT_LIMITS, useJobText } from './job-text.ts';
import { type ImportKind, importRefusalOf, saveText, startImport, templateOf } from './transfer.ts';

type Step =
  | { readonly name: 'choose' }
  | { readonly name: 'checking'; readonly jobId: string }
  | { readonly name: 'sending' };

export interface ImportWizardProps {
  readonly store: MeStore;
  readonly kind: ImportKind;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function ImportWizard({ store, kind, open, onOpenChange }: ImportWizardProps): JSX.Element {
  const t = useTranslations('admin.bulk.wizard');
  const tDialog = useTranslations('ui.dialog');
  const { api, ids } = useRouteContext({ from: '/_app/stores/$storeId' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const fileId = useId();
  const helpId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [showRefusal, setShowRefusal] = useState(false);
  const [step, setStep] = useState<Step>({ name: 'choose' });
  const refusal = file === null ? null : importRefusalOf(file);
  const products = kind === 'product_import';

  const reset = () => {
    setFile(null);
    setShowRefusal(false);
    setStep({ name: 'choose' });
  };

  const send = async (dryRun: boolean) => {
    if (file === null || refusal !== null) {
      setShowRefusal(true);
      return;
    }
    setStep({ name: 'sending' });
    try {
      const job = await startImport({ api, ids }, store.id, { kind, file, dryRun });
      await queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'bulk-jobs'] });
      if (dryRun) {
        setStep({ name: 'checking', jobId: job.id });
        return;
      }
      toast({ title: t('started'), description: t('startedDescription'), tone: 'success' });
      onOpenChange(false);
      reset();
      void navigate({ to: '/stores/$storeId/bulk-jobs', params: { storeId: store.id } });
    } catch (error) {
      setStep({ name: 'choose' });
      toast({ title: t('uploadFailed'), description: describeFailure(error), tone: 'danger' });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent closeLabel={tDialog('close')}>
        <DialogHeader>
          <DialogTitle>{products ? t('productsTitle') : t('inventoryTitle')}</DialogTitle>
          <DialogDescription>
            {products ? t('productsDescription') : t('inventoryDescription')}
          </DialogDescription>
        </DialogHeader>
        {step.name === 'checking' ? (
          <Check
            storeId={store.id}
            jobId={step.jobId}
            filename={file?.name ?? ''}
            onAnother={reset}
            onImport={() => void send(false)}
          />
        ) : (
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void send(true);
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={fileId}>{t('file')}</Label>
              <input
                id={fileId}
                type="file"
                accept=".csv,text/csv"
                aria-describedby={helpId}
                aria-invalid={showRefusal && (file === null || refusal !== null)}
                className="text-sm file:me-3 file:rounded-md file:border file:border-border file:bg-surface-raised file:px-3 file:py-1.5"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setShowRefusal(false);
                }}
              />
              <p id={helpId} className="text-sm text-fg-muted">
                {t('fileHelp', IMPORT_LIMITS)}{' '}
                <button
                  type="button"
                  className="text-accent underline"
                  onClick={() => {
                    const template = templateOf(kind);
                    saveText(template.filename, template.text);
                  }}
                >
                  {t('template')}
                </button>
              </p>
              {showRefusal ? (
                <p role="alert" className="text-sm text-danger">
                  {file === null
                    ? t('chooseFile')
                    : refusal === null
                      ? null
                      : t(`refusals.${messageKeyOf(refusal)}`, IMPORT_LIMITS)}
                </p>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                disabled={step.name === 'sending'}
                onClick={() => void send(false)}
              >
                {t('importNow')}
              </Button>
              <Button type="submit" disabled={step.name === 'sending'}>
                {t('check')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The dry run, followed until it has ended, then what the import would do. */
function Check({
  storeId,
  jobId,
  filename,
  onAnother,
  onImport,
}: {
  readonly storeId: string;
  readonly jobId: string;
  readonly filename: string;
  readonly onAnother: () => void;
  readonly onImport: () => void;
}): JSX.Element {
  const t = useTranslations('admin.bulk');
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const text = useJobText();
  const job = useQuery(bulkJobQuery(api, storeId, jobId));
  const data: BulkJob | undefined = job.data;
  const another = (
    <Button type="button" variant="secondary" onClick={onAnother}>
      {t('wizard.chooseAnother')}
    </Button>
  );

  if (data === undefined || isBulkJobActive(data)) {
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-1">
        <p className="font-medium">{t('wizard.checking', { filename })}</p>
        <p className="text-sm text-fg-muted">
          {data === undefined ? t('wizard.checkingDescription') : text.progress(data)}
        </p>
      </div>
    );
  }
  if (data.status !== 'succeeded') {
    return (
      <>
        <Banner
          tone="danger"
          title={t('wizard.checkFailed')}
          description={
            data.failureReason === null ? text.status(data) : text.failure(data.failureReason)
          }
        />
        <DialogFooter>{another}</DialogFooter>
      </>
    );
  }
  const failed = data.summary.failed;
  return (
    <>
      <div role="status" className="flex flex-col gap-2">
        <p className="font-medium">{text.summary(data)}</p>
        <p className="text-sm text-fg-muted">
          {failed === 0 ? t('wizard.checkedClean') : t('wizard.checkedProblems', { failed })}
        </p>
        {data.errorReport === null ? null : (
          <a className="text-sm text-accent underline" href={data.errorReport.url}>
            {t('errorReport')}
          </a>
        )}
      </div>
      <DialogFooter>
        {another}
        <Button type="button" onClick={onImport}>
          {t('wizard.import')}
        </Button>
      </DialogFooter>
    </>
  );
}
