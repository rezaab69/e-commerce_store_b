import { zodResolver } from '@hookform/resolvers/zod';
import { EmailRequest } from '@sb/contracts';
import { Banner, Button, Form, LoadingState, TextField, useToast } from '@sb/ui';
import { useMutation, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslations } from 'use-intl';
import type { z } from 'zod';

import { useDescribeError, useDescribeFailure } from '../errors.ts';
import { tokenFromHash } from '../session.ts';

/** The token of the emailed link that opened this page, from its fragment. */
export function useLinkToken(): string | null {
  const hash = useLocation({ select: (location) => location.hash });
  return tokenFromHash(hash);
}

/**
 * Uses an emailed link's token once, however often the page renders (React's development mode
 * mounts twice); `run` is the single-use call. The result is only whether it succeeded: the
 * calls answer 204, and a query's data cannot be `undefined`.
 */
export function useTokenOnce(
  kind: string,
  token: string | null,
  run: (token: string) => Promise<unknown>,
): UseQueryResult<true> {
  return useQuery({
    queryKey: ['emailed-link', kind, token] as const,
    queryFn: async () => {
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- checks that the link carries a token; compares with no secret
      if (token === null) throw new Error('no token');
      await run(token);
      return true as const;
    },
    enabled: token !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
    refetchOnWindowFocus: false,
    meta: { session: 'optional' },
  });
}

export function LinkPending(): JSX.Element {
  const t = useTranslations('admin.states');
  return <LoadingState label={t('loading')} className="py-2" />;
}

const emailSchema = EmailRequest;

/** Asks for a new link by email, after one that no longer works. */
export function RequestNewLink({
  send,
  submitLabel,
}: {
  readonly send: (email: string) => Promise<unknown>;
  readonly submitLabel: string;
}): JSX.Element {
  const t = useTranslations('admin.emailedLink');
  const toast = useToast();
  const describeError = useDescribeError('admin.emailedLink.errors');
  const describeFailure = useDescribeFailure();
  const form = useForm<z.input<typeof emailSchema>, unknown, z.output<typeof emailSchema>>({
    resolver: zodResolver(emailSchema),
    defaultValues: { email: '' },
  });
  const request = useMutation({
    mutationFn: ({ email }: z.output<typeof emailSchema>) => send(email),
    meta: { failures: 'local' },
    onSuccess: () => {
      form.reset();
      toast({ title: t('sent'), description: t('sentDescription'), tone: 'success' });
    },
    onError: (error) => {
      form.setError('root', { message: describeFailure(error) });
    },
  });
  const rootError = form.formState.errors.root?.message;
  return (
    <Form
      form={form}
      describeError={describeError}
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          request.mutate(values);
        })(event)
      }
    >
      {rootError === undefined ? null : <Banner tone="danger" title={rootError} />}
      <TextField name="email" label={t('email')} type="email" autoComplete="email" required />
      <Button type="submit" variant="secondary" disabled={request.isPending}>
        {submitLabel}
      </Button>
    </Form>
  );
}
