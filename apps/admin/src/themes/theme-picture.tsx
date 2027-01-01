// How a theme looks, with the sample store: pictures taken of its demo (`pnpm --filter @sb/e2e
// theme-pictures`), in the reading direction of the admin. A theme without one, such as a partner's
// new theme, has a sign in its place.
import { textDirection } from '@sb/i18n';
import { cn } from '@sb/ui';
import { ImageIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

/** The themes of public/themes/. */
const PICTURED: ReadonlySet<string> = new Set(['base', 'atelier', 'bazaar', 'boutique']);

export function ThemePicture({
  theme,
  className,
}: {
  readonly theme: { readonly slug: string; readonly name: string };
  readonly className?: string;
}): JSX.Element {
  const t = useTranslations('admin.themes');
  const language = textDirection(useLocale()) === 'rtl' ? 'fa' : 'en';
  return (
    <div
      className={cn(
        'flex aspect-[1200/825] items-center justify-center overflow-hidden rounded-md border border-border bg-surface-sunken text-fg-muted',
        className,
      )}
    >
      {PICTURED.has(theme.slug) ? (
        <img
          src={`/themes/${theme.slug}-${language}.webp`}
          alt={t('pictureOf', { name: theme.name })}
          width={1200}
          height={825}
          className="size-full object-cover object-top"
        />
      ) : (
        <ImageIcon aria-hidden className="size-8" />
      )}
    </div>
  );
}
