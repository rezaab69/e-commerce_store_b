import { Banner, Button } from '@sb/ui';
import { useMutation } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { type JSX, useEffect, useRef } from 'react';
import { useTranslations } from 'use-intl';
import { z } from 'zod';

import { PageSkeleton } from '../components/route-states.tsx';
import { SecondStep } from '../components/second-step.tsx';
import { SignInCard } from '../components/sign-in-card.tsx';
import { statusOf, useDescribeFailure } from '../errors.ts';

/** The router reads a value of digits as a number. */
const Text = z.union([z.string(), z.number()]).transform(String).optional().catch(undefined);

/** Where the single sign-on provider sends the browser back to. The second factor comes next. */
export const Route = createFileRoute('/sign-in_/external')({
  validateSearch: z.object({ code: Text, state: Text }),
  component: ExternalSignIn,
});

function ExternalSignIn(): JSX.Element {
  const t = useTranslations('signIn');
  const { api } = Route.useRouteContext();
  const { code, state } = Route.useSearch();
  const navigate = Route.useNavigate();
  const describeFailure = useDescribeFailure();
  const complete = useMutation({
    mutationFn: (body: { code: string; state: string }) =>
      api.completeConsoleExternalSignIn({ body }),
  });
  // The code works once, so it is sent once, also when React runs the effect twice.
  const sentRef = useRef(false);
  const { mutate } = complete;
  useEffect(() => {
    if (code === undefined || state === undefined || sentRef.current) return;
    sentRef.current = true;
    mutate({ code, state });
  }, [code, state, mutate]);

  if (complete.isSuccess) {
    return (
      <SecondStep
        onExpired={() => {
          void navigate({ to: '/sign-in', search: { ended: true }, replace: true });
        }}
      />
    );
  }
  const answered = code !== undefined && state !== undefined;
  if (answered && !complete.isError) {
    return (
      <SignInCard title={t('title')}>
        <PageSkeleton />
      </SignInCard>
    );
  }
  return (
    <SignInCard title={t('title')}>
      <Banner
        tone="danger"
        title={
          answered && statusOf(complete.error) !== 401
            ? describeFailure(complete.error)
            : t('externalRefused')
        }
      />
      <Button asChild>
        <Link to="/sign-in">{t('back')}</Link>
      </Button>
    </SignInCard>
  );
}
