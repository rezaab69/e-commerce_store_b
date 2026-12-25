// What is left to do after the products or customers of another platform came in (P6.10.2): what the
// file could not say, and the old addresses, for which the import leaves a file of redirects.
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@sb/ui';
import { Link } from '@tanstack/react-router';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

import type { BulkJob } from '../api.ts';

/** Whether the job brought another platform's products or customers in. */
export function isMigration(job: BulkJob): boolean {
  return (
    job.status === 'succeeded' &&
    !job.dryRun &&
    (job.source === 'shopify' || job.source === 'woocommerce')
  );
}

function Step({
  title,
  children,
  action,
}: {
  readonly title: string;
  readonly children: ReactNode;
  readonly action?: ReactNode;
}): JSX.Element {
  return (
    <li className="flex flex-col gap-1 border-b border-border pb-3 last:border-b-0">
      <span className="font-medium">{title}</span>
      <span className="text-sm text-fg-muted">{children}</span>
      {action === undefined ? null : (
        <span className="flex flex-wrap gap-3 text-sm text-accent underline">{action}</span>
      )}
    </li>
  );
}

export function MigrationChecklist({
  job,
  storeId,
}: {
  readonly job: BulkJob;
  readonly storeId: string;
}): JSX.Element {
  const t = useTranslations('admin.bulk.checklist');
  const tDialog = useTranslations('ui.dialog');
  const params = { storeId };
  const isWoo = job.source === 'woocommerce';
  const report =
    job.errorReport === null ? null : (
      <Step title={t('report')} action={<a href={job.errorReport.url}>{t('reportAction')}</a>}>
        {t('reportHelp', { failed: job.summary.failed })}
      </Step>
    );
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm">{t('open')}</Button>
      </DialogTrigger>
      <DialogContent closeLabel={tDialog('close')} className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {job.kind === 'customer_import' ? (
          <ol className="flex flex-col gap-3">
            {report}
            <Step title={t('consent')}>{t(isWoo ? 'consentWoo' : 'consentShopify')}</Step>
            <Step title={t('accounts')}>{t('accountsHelp')}</Step>
            <Step
              title={t('addresses')}
              action={
                <Link to="/stores/$storeId/customers" params={params}>
                  {t('addressesAction')}
                </Link>
              }
            >
              {t('addressesHelp')}
            </Step>
          </ol>
        ) : (
          <ol className="flex flex-col gap-3">
            {report}
            <Step
              title={t('products')}
              action={
                <Link to="/stores/$storeId/products" params={params}>
                  {t('productsAction')}
                </Link>
              }
            >
              {t('productsHelp')}
            </Step>
            <Step
              title={t('stock')}
              action={
                <Link to="/stores/$storeId/inventory" params={params}>
                  {t('stockAction')}
                </Link>
              }
            >
              {t('stockHelp')}
            </Step>
            <Step
              title={t('collections')}
              action={
                <Link to="/stores/$storeId/collections" params={params}>
                  {t('collectionsAction')}
                </Link>
              }
            >
              {t(isWoo ? 'collectionsWoo' : 'collectionsShopify')}
            </Step>
            <Step
              title={t('redirects')}
              action={
                <>
                  {job.result === null ? null : (
                    <a href={job.result.url}>{t('redirectsDownload')}</a>
                  )}
                  <Link to="/stores/$storeId/content/redirects" params={params}>
                    {t('redirectsAction')}
                  </Link>
                </>
              }
            >
              {t(isWoo ? 'redirectsWoo' : 'redirectsShopify')}
            </Step>
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
