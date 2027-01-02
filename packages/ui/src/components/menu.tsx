// Menus, a side drawer and badges: the shell's store switcher and user menu, its navigation on
// narrow screens (UX §6.1), and short status labels.
import { XIcon } from 'lucide-react';
import { Dialog as DialogPrimitive, DropdownMenu as MenuPrimitive } from 'radix-ui';
import type { ComponentProps, JSX } from 'react';

import { cn } from '../cn.ts';

/** A menu of actions opened from a button: `DropdownMenu`, `…Trigger`, `…Content`, `…Item`. */
export const DropdownMenu = MenuPrimitive.Root;

export const DropdownMenuTrigger = MenuPrimitive.Trigger;

export const DropdownMenuGroup = MenuPrimitive.Group;

export const DropdownMenuRadioGroup = MenuPrimitive.RadioGroup;

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  align = 'start',
  ...props
}: ComponentProps<typeof MenuPrimitive.Content>): JSX.Element {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        align={align}
        className={cn(
          'z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-56 overflow-y-auto origin-(--radix-dropdown-menu-content-transform-origin) rounded-lg border border-border bg-surface-raised p-1.5 text-fg shadow-md data-[state=open]:animate-pop',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  );
}

const ITEM_CLASSES =
  'relative flex cursor-default items-center gap-2 rounded-sm px-2.5 py-1.5 text-sm outline-none select-none pointer-coarse:min-h-11 data-disabled:opacity-50 data-highlighted:bg-surface-sunken [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-muted';

export interface DropdownMenuItemProps extends ComponentProps<typeof MenuPrimitive.Item> {
  /** `danger` for what destroys something. */
  readonly tone?: 'neutral' | 'danger';
}

export function DropdownMenuItem({
  className,
  tone = 'neutral',
  ...props
}: DropdownMenuItemProps): JSX.Element {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        ITEM_CLASSES,
        tone === 'danger' &&
          'text-danger data-highlighted:bg-danger-soft data-highlighted:text-on-danger-soft [&_svg]:text-current',
        className,
      )}
      {...props}
    />
  );
}

/** One choice of several, marked when chosen: the current store in the switcher. */
export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof MenuPrimitive.RadioItem>): JSX.Element {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(ITEM_CLASSES, 'ps-7 data-[state=checked]:font-semibold', className)}
      {...props}
    >
      <span className="absolute start-2 flex size-3.5 items-center justify-center">
        <MenuPrimitive.ItemIndicator>
          <span className="block size-2 rounded-full bg-accent" />
        </MenuPrimitive.ItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Label>): JSX.Element {
  return (
    <MenuPrimitive.Label
      data-slot="dropdown-menu-label"
      className={cn('px-2.5 py-1.5 text-xs font-medium text-fg-muted', className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof MenuPrimitive.Separator>): JSX.Element {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('-mx-1.5 my-1.5 h-px bg-border', className)}
      {...props}
    />
  );
}

/** A panel that slides in from the inline start, over the page: the navigation on phones. */
export const Drawer = DialogPrimitive.Root;

export const DrawerTrigger = DialogPrimitive.Trigger;

export const DrawerTitle = DialogPrimitive.Title;

export const DrawerClose = DialogPrimitive.Close;

export interface DrawerContentProps extends ComponentProps<typeof DialogPrimitive.Content> {
  /** The accessible name of the close button. */
  readonly closeLabel: string;
}

export function DrawerContent({
  className,
  children,
  closeLabel,
  ...props
}: DrawerContentProps): JSX.Element {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="drawer-overlay"
        className="fixed inset-0 z-50 bg-overlay backdrop-blur-[2px]"
      />
      <DialogPrimitive.Content
        data-slot="drawer-content"
        className={cn(
          'fixed inset-y-0 start-0 z-50 flex w-72 max-w-[85vw] flex-col gap-4 overflow-y-auto border-e border-border bg-surface p-4 text-fg shadow-lg data-[state=open]:animate-slide rtl:[--sb-slide-from:2rem]',
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          data-slot="drawer-close"
          className="absolute end-3 top-3 inline-flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-sunken hover:text-fg pointer-coarse:size-11"
        >
          <XIcon aria-hidden className="size-4" />
          <span className="sr-only">{closeLabel}</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const BADGE_TONES: Readonly<Record<BadgeTone, string>> = {
  neutral: 'bg-neutral-soft text-on-neutral-soft',
  accent: 'bg-accent-soft text-on-accent-soft',
  success: 'bg-success-soft text-on-success-soft',
  warning: 'bg-warning-soft text-on-warning-soft',
  danger: 'bg-danger-soft text-on-danger-soft',
};

export interface BadgeProps extends ComponentProps<'span'> {
  readonly tone?: BadgeTone;
}

/** A short status label; its text carries the meaning, the color only repeats it (UX §10). */
export function Badge({ tone = 'neutral', className, ...props }: BadgeProps): JSX.Element {
  return (
    <span
      data-slot="badge"
      data-tone={tone}
      className={cn(
        // The border is seen only where the system forces its own colors.
        'inline-flex items-center rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        BADGE_TONES[tone],
        className,
      )}
      {...props}
    />
  );
}
