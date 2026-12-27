// What the admin does with a failed API call (UX §5 "Feedback"; engineering standards §7.1):
// field issues go back onto the form's fields, everything else is described in the catalog's
// words. Messages of the API are English (product vision D1) and are shown only for issues the
// catalog has no message for.
import { ApiError } from '@sb/api-client';
import type { DescribeError } from '@sb/ui';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { useCallback } from 'react';
import { useTranslations } from 'use-intl';

type ErrorCode = NonNullable<ApiError['problem']>['code'];

export function problemCodeOf(error: unknown): ErrorCode | null {
  return error instanceof ApiError ? (error.problem?.code ?? null) : null;
}

export function statusOf(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null;
}

/** A fact of the problem's `meta`, such as the `reason` of a conflict. */
export function problemMeta(error: unknown, key: string): string | number | boolean | undefined {
  return error instanceof ApiError ? error.problem?.meta[key] : undefined;
}

/** The session is missing or has ended. */
export function isUnauthenticated(error: unknown): boolean {
  return statusOf(error) === 401;
}

/** Worth trying again unchanged: no answer, the server failed, or it asked to wait. */
export function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  return (
    error.kind === 'network' ||
    (error.status !== null && (error.status >= 500 || error.status === 429))
  );
}

/**
 * Puts the API's field issues on the form's fields of the same path, marked as coming from the
 * server; returns the issues no field of `fields` holds.
 */
export function applyFieldIssues<T extends FieldValues>(
  error: unknown,
  setError: UseFormSetError<T>,
  fields: readonly Path<T>[],
): readonly { readonly path: string; readonly code: string; readonly message: string }[] {
  if (!(error instanceof ApiError) || error.problem === null) return [];
  const known = new Set<string>(fields);
  const rest = [];
  let focused = false;
  for (const issue of error.problem.errors) {
    if (!known.has(issue.path)) {
      rest.push(issue);
      continue;
    }
    setError(
      issue.path as Path<T>,
      { type: issue.code, message: issue.message, types: { server: true } },
      { shouldFocus: !focused },
    );
    focused = true;
  }
  return rest;
}

type Translator = ReturnType<typeof useTranslations>;

/** The translator for a key known only at run time; `has` checks it first. */
interface RuntimeTranslator {
  (key: string): string;
  has: (key: string) => boolean;
}

/** A message of the catalog by a key built at run time, or `null` when there is none. */
export function optionalMessage(t: Translator, key: string): string | null {
  // Verified boundary: the typed keys are a union too large to spell out; `has` guards the call.
  const runtime = t as unknown as RuntimeTranslator;
  return runtime.has(key) ? runtime(key) : null;
}

/** A snake-case code as a camel-case catalog key, as a type: `'too_small'` → `'tooSmall'`. */
export type MessageKeyOf<Code extends string> = Code extends `${infer Head}_${infer Tail}`
  ? `${Head}${Capitalize<MessageKeyOf<Tail>>}`
  : Code;

/** A code of the API or of Zod as a catalog key: `too_small` → `tooSmall`. */
export function messageKeyOf<Code extends string>(code: Code): MessageKeyOf<Code> {
  // Verified boundary: the replacement is what `MessageKeyOf` spells out for the type.
  return code.replace(/_([a-z])/g, (_match, letter: string) =>
    letter.toUpperCase(),
  ) as MessageKeyOf<Code>;
}

/** A sort of a list as a catalog key: `title` stays, `-title` (descending) is `titleDesc`. */
export function sortKeyOf<Sort extends string>(
  sort: Sort,
): Sort extends `-${infer Field}` ? `${Field}Desc` : Sort {
  // Verified boundary: the same rule as the return type.
  return (sort.startsWith('-') ? `${sort.slice(1)}Desc` : sort) as Sort extends `-${infer Field}`
    ? `${Field}Desc`
    : Sort;
}

/**
 * Describes a field's error from the catalog: first `<namespace>.<field>.<code>`, then the
 * API's own message for an issue it reported, then `admin.fieldErrors.<code>`.
 */
export function useDescribeError(namespace: string): DescribeError {
  const t = useTranslations();
  return useCallback<DescribeError>(
    (name, error) => {
      const code = messageKeyOf(error.type);
      const specific = optionalMessage(t, `${namespace}.${name}.${code}`);
      if (specific !== null) return specific;
      if (error.types?.server === true && error.message !== undefined) return error.message;
      return optionalMessage(t, `admin.fieldErrors.${code}`) ?? t('admin.fieldErrors.invalid');
    },
    [t, namespace],
  );
}

/** Failures with a sentence of their own; any other is unexpected, or a server problem. */
const FAILURE_KEYS: Partial<
  Record<
    ErrorCode,
    | 'rateLimited'
    | 'forbidden'
    | 'notFound'
    | 'versionConflict'
    | 'planLimit'
    | 'outOfService'
    | 'notConfirmed'
    | 'mfaEnrollment'
  >
> = {
  rate_limited: 'rateLimited',
  forbidden: 'forbidden',
  not_found: 'notFound',
  version_conflict: 'versionConflict',
  plan_limit_exceeded: 'planLimit',
  store_out_of_service: 'outOfService',
  reauthentication_required: 'notConfirmed',
  mfa_enrollment_required: 'mfaEnrollment',
};

/** What a visit of platform staff is refused (P7.4.4): a role has nothing to do with it. */
const VISIT_KEYS: Readonly<Record<string, 'supportReadOnly' | 'supportExcluded'>> = {
  support_read_only: 'supportReadOnly',
  support_excluded: 'supportExcluded',
};

/** A sentence for a failure that is not about one field: what happened and what to do. */
export function useDescribeFailure(): (error: unknown) => string {
  const t = useTranslations('admin.failures');
  return useCallback(
    (error: unknown) => {
      if (!(error instanceof ApiError)) return t('unexpected');
      if (error.kind === 'network') return t('network');
      if (error.kind === 'contract') return t('unexpected');
      const visit = VISIT_KEYS[String(problemMeta(error, 'reason'))];
      if (visit !== undefined) return t(visit);
      const known = error.problem === null ? undefined : FAILURE_KEYS[error.problem.code];
      if (known !== undefined) return t(known);
      return error.status !== null && error.status >= 500
        ? t('server', { requestId: error.requestId ?? '' })
        : t('unexpected');
    },
    [t],
  );
}
