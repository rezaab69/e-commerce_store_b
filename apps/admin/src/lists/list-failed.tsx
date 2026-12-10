import { Banner, Button } from '@sb/ui';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import { useDescribeFailure } from '../errors.ts';

/** A list that did not load: what happened, and a way to try again. */
export function ListFailed({
  error,
  retry,
}: {
  readonly error: unknown;
  readonly retry: () => void;
}): JSX.Element {
  const tLists = useTranslations('admin.lists');
  const describeFailure = useDescribeFailure();
  return (
    <Banner
      tone="danger"
      title={tLists('loadFailed')}
      description={describeFailure(error)}
      action={
        <Button variant="secondary" onClick={retry}>
          {tLists('retry')}
        </Button>
      }
    />
  );
}
