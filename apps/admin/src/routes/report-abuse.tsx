import { zodResolver } from '@hookform/resolvers/zod';
import { ABUSE_REPORT_CATEGORIES, EmailAddress, ReportAbuseRequest } from '@sb/contracts';
import { Banner, Button, Form, SelectField, TextareaField, TextField } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { AuthCard, AuthFrame } from '../components/auth-layout.tsx';
import {
  applyFieldIssues,
  messageKeyOf,
  problemCodeOf,
  useDescribeError,
  useDescribeFailure,
} from '../errors.ts';

/** A link may name the page that it was followed from. */
const reportSearch = z.object({ url: z.string().max(2000).optional().catch(undefined) });

/** Reports of abuse from everybody, signed in or not (P7.8.3; security §14). */
export const Route = createFileRoute('/report-abuse')({
  validateSearch: reportSearch,
  component: ReportAbusePage,
});

const schema = ReportAbuseRequest.extend({
  // An empty field is no address.
  reporterEmail: z
    .string()
    .transform((value) => (value.trim() === '' ? null : value))
    .pipe(EmailAddress.nullable()),
});

type Values = z.input<typeof schema>;
type Report = z.output<typeof schema>;

function ReportAbusePage(): JSX.Element {
  const t = useTranslations('admin.reportAbuse');
  const { api } = Route.useRouteContext();
  const { url = '' } = Route.useSearch();
  const describeError = useDescribeError('admin.reportAbuse.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<Values, unknown, Report>({
    resolver: zodResolver(schema),
    defaultValues: { url, category: 'fraud', details: '', reporterEmail: '' },
  });
  const rootError = form.formState.errors.root?.message;
  const report = useMutation({
    mutationFn: (body: Report) => api.reportAbuse({ body }),
    meta: { failures: 'local' },
    onError: (error) => {
      if (problemCodeOf(error) === 'validation_error') {
        applyFieldIssues(error, form.setError, ['url', 'category', 'details', 'reporterEmail']);
      } else {
        form.setError('root', { message: describeFailure(error) });
      }
    },
  });
  if (report.isSuccess) {
    return (
      <AuthFrame>
        <div role="status">
          <AuthCard title={t('sentTitle')} description={t('sentDescription')} />
        </div>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame>
      <AuthCard title={t('title')} description={t('description')}>
        {rootError === undefined ? null : (
          <Banner tone="danger" title={t('failed')} description={rootError} />
        )}
        <Form
          form={form}
          describeError={describeError}
          onSubmit={(event) =>
            void form.handleSubmit((values) => {
              report.mutate(values);
            })(event)
          }
        >
          <TextField
            name="url"
            type="url"
            dir="ltr"
            label={t('url')}
            description={t('urlHelp')}
            required
          />
          <SelectField
            name="category"
            label={t('category')}
            options={ABUSE_REPORT_CATEGORIES.map((category) => ({
              value: category,
              label: t(`categories.${messageKeyOf(category)}`),
            }))}
          />
          <TextareaField
            name="details"
            label={t('details')}
            description={t('detailsHelp')}
            required
          />
          <TextField
            name="reporterEmail"
            type="email"
            autoComplete="email"
            label={t('email')}
            description={t('emailHelp')}
          />
          <Button type="submit" disabled={report.isPending} aria-busy={report.isPending}>
            {t('submit')}
          </Button>
        </Form>
      </AuthCard>
    </AuthFrame>
  );
}
