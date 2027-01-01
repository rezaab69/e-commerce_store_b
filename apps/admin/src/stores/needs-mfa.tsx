import { Banner, Button, Page, PageHeader } from '@sb/ui';
import { Link } from '@tanstack/react-router';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

import type { MeStore } from '../api.ts';

/** In place of every page of a store whose organization asks for a second factor (P7.5.2). */
export function NeedsMfa({ store }: { readonly store: MeStore }): JSX.Element {
  const t = useTranslations('admin.needsMfa');
  return (
    <Page width="form">
      <PageHeader title={t('title')} />
      <Banner
        tone="warning"
        title={t('what', { store: store.name })}
        description={t('how')}
        action={
          <Button asChild>
            <Link to="/account/security">{t('action')}</Link>
          </Button>
        }
      />
    </Page>
  );
}
