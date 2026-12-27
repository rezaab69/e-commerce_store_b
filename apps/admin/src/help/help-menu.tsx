// Help, on every page (P7.9.3): the article about the page itself, the help center, whom to write
// to, and how the platform is doing. What the platform has not set up is not there.
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@sb/ui';
import { useLocation } from '@tanstack/react-router';
import { ActivityIcon, BookOpenIcon, CircleHelpIcon, LibraryIcon, MailIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { env, siteUrl } from '../env.ts';
import { articleFor } from './articles.ts';

export function HelpMenu(): JSX.Element | null {
  const t = useTranslations('admin.help');
  const locale = useLocale();
  const pathname = useLocation({ select: (location) => location.pathname });
  const links = [
    {
      name: 'page',
      icon: BookOpenIcon,
      href: siteUrl(`/help/${articleFor(pathname)}`, locale),
    },
    { name: 'center', icon: LibraryIcon, href: siteUrl('/help', locale) },
    {
      name: 'write',
      icon: MailIcon,
      href: env.VITE_SUPPORT_EMAIL === undefined ? undefined : `mailto:${env.VITE_SUPPORT_EMAIL}`,
    },
    { name: 'status', icon: ActivityIcon, href: env.VITE_STATUS_URL },
  ] as const;
  const offered = links.filter(({ href }) => href !== undefined);
  if (offered.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon">
          <CircleHelpIcon aria-hidden />
          <span className="sr-only">{t('open')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {offered.map(({ href, icon: Icon, name }) => (
          <DropdownMenuItem key={name} asChild>
            <a href={href} target="_blank" rel="noreferrer">
              <Icon aria-hidden />
              {t(name)}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
