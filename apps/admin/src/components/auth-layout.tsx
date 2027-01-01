import type { JSX, ReactNode } from 'react';

import { Brand } from './brand.tsx';
import { LanguageSwitch } from './language-switch.tsx';

export interface AuthCardProps {
  readonly title: string;
  readonly description?: ReactNode;
  readonly children?: ReactNode;
  /** Links under the card: "Already have an account? Sign in". */
  readonly footer?: ReactNode;
}

/** The public pages' frame: the product's name, one card, nothing else to do (UX §1). */
export function AuthFrame({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-4 px-4 py-3 md:px-6">
        <Brand />
        <LanguageSwitch />
      </header>
      <main id="main" tabIndex={-1} className="flex flex-1 justify-center px-4 pt-6 pb-12 md:pt-16">
        {children}
      </main>
    </div>
  );
}

/** One public page's card, with its `h1`. */
export function AuthCard({ title, description, children, footer }: AuthCardProps): JSX.Element {
  return (
    <div className="flex w-full max-w-md flex-col gap-6">
      <section className="flex flex-col gap-6 rounded-lg border border-border bg-surface-raised p-6 shadow-md sm:p-8">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight md:text-2xl tracking-tight">
            {title}
          </h1>
          {description === undefined ? null : <p className="text-fg-muted">{description}</p>}
        </div>
        {children}
      </section>
      {footer === undefined ? null : (
        <div className="flex flex-col items-center gap-2 text-sm">{footer}</div>
      )}
    </div>
  );
}
