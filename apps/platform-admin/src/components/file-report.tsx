import { ABUSE_REPORT_CATEGORIES, EmailAddress, fileAbuseReport } from '@sb/contracts';
import { SelectField, TextareaField, TextField } from '@sb/ui';
import { useRouter } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { ActionDialog } from './action-dialog.tsx';

const Report = fileAbuseReport.body.extend({
  /** An empty field is no address. */
  reporterEmail: z
    .string()
    .trim()
    .transform((email) => (email === '' ? null : email))
    .pipe(EmailAddress.nullable()),
});

/** A report that came by email or telephone (P7.4.5). */
export function FileReport({ url = '' }: { readonly url?: string }): JSX.Element {
  const t = useTranslations('abuse');
  const { api } = useRouter().options.context;
  return (
    <ActionDialog
      label={t('file')}
      title={t('file')}
      description={t('fileHelp')}
      schema={Report}
      defaults={{ category: 'other', url, details: '', reporterEmail: '' }}
      run={(body) => api.fileAbuseReport({ body })}
    >
      <SelectField
        name="category"
        label={t('category')}
        options={ABUSE_REPORT_CATEGORIES.map((value) => ({
          value,
          label: value.replaceAll('_', ' '),
        }))}
      />
      <TextField name="url" type="url" label={t('url')} required />
      <TextareaField name="details" label={t('details')} rows={4} required />
      <TextField name="reporterEmail" type="email" label={t('reporterEmail')} />
    </ActionDialog>
  );
}
