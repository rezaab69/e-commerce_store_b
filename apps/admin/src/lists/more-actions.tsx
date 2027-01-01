// The actions of a page that are needed now and then, in one menu beside its one primary action
// (UX §9): exports, imports and changes of many records at once.
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@sb/ui';
import { ChevronDownIcon } from 'lucide-react';
import type { JSX, ReactNode } from 'react';
import { useTranslations } from 'use-intl';

/** `children`: the `DropdownMenuItem`s. */
export function MoreActions({ children }: { readonly children: ReactNode }): JSX.Element {
  const t = useTranslations('admin.lists');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary">
          {t('moreActions')}
          <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
