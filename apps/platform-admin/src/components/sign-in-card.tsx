import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

/** The page of somebody who is not signed in: the console's name and one card. */
export function SignInCard({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element {
  const t = useTranslations('shell');
  return (
    <main id="main" className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-4 pt-16">
      <p className="text-base font-semibold tracking-tight">{t('productName')}</p>
      <section className="flex flex-col gap-4 surface-card p-6 shadow-md sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        {children}
      </section>
    </main>
  );
}
