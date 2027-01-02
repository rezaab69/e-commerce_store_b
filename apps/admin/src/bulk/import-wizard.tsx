// The import wizard (P2.7.5, P6.10.2; UX §4 "Products"): choose a CSV file, say what its columns are
// when it comes from elsewhere, check it with a dry run that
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

import { detectImportSource } from '@sb/contracts';
import { type BulkJob, bulkJobQuery, isBulkJobActive, type MeStore } from '../api.ts';
import { messageKeyOf, useDescribeFailure } from '../errors.ts';
import { useStoreCurrency } from '../stores/use-store-formatters.ts';
import { ColumnMapping, type FileOrigin, mappingProblems } from './column-mapping.tsx';
import { type CsvHead, csvHeadOf } from './csv-head.ts';
import { IMPORT_LIMITS, useJobText } from './job-text.ts';
import { type ImportKind, importRefusalOf, saveText, startImport, templateOf } from './transfer.ts';

type Step =
  | { readonly name: 'choose' }
  | { readonly name: 'columns'; readonly head: CsvHead; readonly isUnknown: boolean }
  | { readonly name: 'checking'; readonly jobId: string };

const SUBJECTS = {
  product_import: 'products',
  inventory_import: 'inventory',
  customer_import: 'customers',
} as const satisfies Record<ImportKind, string>;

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
  const [isSending, setIsSending] = useState(false);
  /** `null` while the file is the platform's own, whose columns say what they are. */
  const [origin, setOrigin] = useState<FileOrigin | null>(null);
  const currency = useStoreCurrency();
  const refusal = file === null ? null : importRefusalOf(file);
  const subject = SUBJECTS[kind];

  const reset = () => {
    setFile(null);
    setShowRefusal(false);
    setStep({ name: 'choose' });
    setOrigin(null);
  };

  /** The columns of a file from elsewhere are shown before it is sent; `null` for the platform's own. */
  const columnsOf = async (chosen: File): Promise<Extract<Step, { name: 'columns' }> | null> => {
    if (kind === 'inventory_import') return null;
    const head = await csvHeadOf(chosen);
    // A file without a first row is the worker's to refuse, which says why.
    if (head.header.length === 0) return null;
    const source = detectImportSource(kind, head.header);
    if (source === 'storebuilder') return null;
    setOrigin({ source: source ?? 'storebuilder', mapping: {}, amountsIn: 'currency' });
    return { name: 'columns', head, isUnknown: source === null };
  };

  const send = async (dryRun: boolean) => {
    if (file === null || refusal !== null) {
      setShowRefusal(true);
      return;
    }
    if (step.name === 'choose') {
      const columns = await columnsOf(file);
      setShowRefusal(false);
      if (columns !== null) {
        setStep(columns);
        return;
      }
    }
    if (step.name === 'columns' && kind !== 'inventory_import' && origin !== null) {
      const { missing, doubled } = mappingProblems(kind, step.head, origin);
      if (missing.length > 0 || doubled.length > 0) {
        setShowRefusal(true);
        return;
      }
    }
    setIsSending(true);
    try {
      const job = await startImport({ api, ids }, store.id, { kind, file, dryRun, origin });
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
      // Back to where they were, to try again.
      toast({ title: t('uploadFailed'), description: describeFailure(error), tone: 'danger' });
    } finally {
      setIsSending(false);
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
          <DialogTitle>
            {step.name === 'columns' ? t('columnsTitle') : t(`${subject}Title`)}
          </DialogTitle>
          <DialogDescription>
            {step.name === 'columns'
              ? t('columnsDescription', { filename: file?.name ?? '' })
              : t(`${subject}Description`)}
          </DialogDescription>
        </DialogHeader>
        {step.name === 'checking' ? (
          <Check
            storeId={store.id}
            jobId={step.jobId}
            filename={file?.name ?? ''}
            onColumns={
              origin === null
                ? null
                : () => {
                    void csvHeadOf(file ?? new Blob()).then((head) => {
                      setStep({ name: 'columns', head, isUnknown: false });
                    });
                  }
            }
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
            {step.name === 'columns' && kind !== 'inventory_import' && origin !== null ? (
              <ColumnMapping
                kind={kind}
                head={step.head}
                origin={origin}
                isUnknown={step.isUnknown}
                sellsInRials={currency === 'IRR'}
                showProblems={showRefusal}
                onChange={setOrigin}
              />
            ) : (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={fileId}>{t('file')}</Label>
                <input
                  id={fileId}
                  type="file"
                  accept=".csv,text/csv"
                  aria-describedby={helpId}
                  aria-invalid={showRefusal && (file === null || refusal !== null)}
                  className="text-sm file:me-3 file:h-9 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-border file:bg-surface-raised file:px-3.5 file:font-medium file:text-fg file:shadow-sm"
                  onChange={(event) => {
                    setFile(event.target.files?.[0] ?? null);
                    setShowRefusal(false);
                  }}
                />
                <p id={helpId} className="text-sm text-fg-muted">
                  {t('fileHelp', IMPORT_LIMITS)}{' '}
                  <button
                    type="button"
                    className="text-link-inline"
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
            )}
            <DialogFooter>
              {step.name === 'columns' ? (
                <Button type="button" variant="ghost" onClick={reset}>
                  {t('back')}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                disabled={isSending}
                onClick={() => void send(false)}
              >
                {t('importNow')}
              </Button>
              <Button type="submit" disabled={isSending}>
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
  onColumns,
  onAnother,
  onImport,
}: {
  readonly storeId: string;
  readonly jobId: string;
  readonly filename: string;
  /** Back to what the columns are; `null` for the platform's own file. */
  readonly onColumns: (() => void) | null;
  readonly onAnother: () => void;
  readonly onImport: () => void;
}): JSX.Element {
  const t = useTranslations('admin.bulk');
  const { api } = useRouteContext({ from: '/_app/stores/$storeId' });
  const text = useJobText();
  const job = useQuery(bulkJobQuery(api, storeId, jobId));
  const data: BulkJob | undefined = job.data;
  const another = (
    <>
      {onColumns === null ? null : (
        <Button type="button" variant="ghost" onClick={onColumns}>
          {t('wizard.columnsTitle')}
        </Button>
      )}
      <Button type="button" variant="secondary" onClick={onAnother}>
        {t('wizard.chooseAnother')}
      </Button>
    </>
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
        {data.errorReport === null ? null : (
          <a className="text-sm text-link" href={data.errorReport.url}>
            {t('errorReport')}
          </a>
        )}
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
          {failed > 0
            ? t('wizard.checkedProblems', { failed })
            : t(data.issueCount === 0 ? 'wizard.checkedClean' : 'wizard.checkedNotes')}
        </p>
        {data.errorReport === null ? null : (
          <a className="text-sm text-link" href={data.errorReport.url}>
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
