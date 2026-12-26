// What the console does with a failed call. Its readers are the platform's own staff and it is in
// English, as are the sentences of the API, so it shows those.
import { ApiError } from '@sb/api-client';
import type { DescribeError } from '@sb/ui';
import { useCallback } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { useTranslations } from 'use-intl';

export function statusOf(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null;
}

/** Worth trying again unchanged. */
export function isTransient(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.kind === 'network' || (error.status !== null && error.status >= 500))
  );
}

/** Puts the API's issues on the fields they belong to; says whether every issue has one. */
export function applyIssues<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly string[],
): boolean {
  const issues = error instanceof ApiError ? (error.problem?.errors ?? []) : [];
  const own = issues.filter(({ path }) => fields.includes(path));
  for (const { code, message, path } of own) {
    setError(path as Path<T>, { type: code, message, types: { server: true } });
  }
  return issues.length > 0 && own.length === issues.length;
}

/** A field's error: the API's sentence, or one for what the form itself checks. */
export function useDescribeError(): DescribeError {
  const t = useTranslations('fieldErrors');
  return useCallback<DescribeError>(
    (_name, error) => {
      if (error.types?.server === true && error.message !== undefined) return error.message;
      return error.type === 'too_small' || error.type === 'invalid_type'
        ? t('missing')
        : t('invalid');
    },
    [t],
  );
}

/** What happened, in a sentence. */
export function useDescribeFailure(): (error: unknown) => string {
  const t = useTranslations('failures');
  return useCallback(
    (error: unknown) => {
      if (!(error instanceof ApiError)) return t('unexpected');
      if (error.kind === 'network') return t('network');
      if (error.status !== null && error.status >= 500) {
        return t('server', { requestId: error.requestId ?? '' });
      }
      const detail = error.problem?.detail ?? '';
      return detail === '' ? t('unexpected') : detail;
    },
    [t],
  );
}
