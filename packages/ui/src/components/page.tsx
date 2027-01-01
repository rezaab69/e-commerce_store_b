// The parts every admin page is built from (UX §5, §6.1): its header, the sticky save bar of an
// edit page, and the states a page or section shows when empty, loading or failed.
import { CircleAlertIcon, InboxIcon, InfoIcon, TriangleAlertIcon } from 'lucide-react';
import type { ComponentProps, JSX, ReactNode } from 'react';

import { cn } from '../cn.ts';
import { Button } from './button.tsx';
import { Skeleton } from './skeleton.tsx';

export interface PageProps extends ComponentProps<'div'> {
  /**
   * `full` for lists and dashboards, which take all the room; `form` for settings and other forms;
   * `editor` for a form with a column beside it. All begin at the same edge, so that nothing moves
   * sideways from page to page.
   */
  readonly width?: 'full' | 'form' | 'editor';
}

const PAGE_WIDTHS = { full: '', form: 'max-w-form', editor: 'max-w-editor' } as const;

/** What a page of the admin stands in: its width, and the space between its parts. */
export function Page({ width = 'full', className, ...props }: PageProps): JSX.Element {
  return (
    <div
      data-slot="page"
      data-width={width}
      className={cn('flex w-full min-w-0 flex-1 flex-col gap-6', PAGE_WIDTHS[width], className)}
      {...props}
    />
  );
}

export interface PageHeaderProps {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  /** The page's actions, the primary one last: it sits at the inline end (UX §6.1). */
  readonly actions?: ReactNode;
  /** A link back to the parent page, shown above the title. */
  readonly back?: ReactNode;
  readonly className?: string;
}

/** The page's title, as its only `h1`, with its actions. */
export function PageHeader({
  title,
  description,
  actions,
  back,
  className,
}: PageHeaderProps): JSX.Element {
  return (
    <header data-slot="page-header" className={cn('flex flex-col gap-2', className)}>
      {back}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-xl font-semibold tracking-tight break-words md:text-2xl">{title}</h1>
          {description === undefined ? null : (
            <p className="max-w-3xl text-fg-muted">{description}</p>
          )}
        </div>
        {actions === undefined ? null : (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
    </header>
  );
}

export interface SaveBarProps {
  /** Shown while the form has unsaved changes. */
  readonly visible: boolean;
  /** "Unsaved changes". */
  readonly message: string;
  readonly discardLabel: string;
  readonly saveLabel: string;
  readonly onDiscard: () => void;
  /** The id of the form the save button submits. */
  readonly form: string;
  readonly saving?: boolean;
}

/**
 * The bar an edit page shows while it has unsaved changes (UX §5): pinned to the bottom of the
 * viewport, with "Discard" and "Save". Its save button submits the form named by `form`.
 */
export function SaveBar({
  visible,
  message,
  discardLabel,
  saveLabel,
  onDiscard,
  form,
  saving = false,
}: SaveBarProps): JSX.Element | null {
  if (!visible) return null;
  return (
    <div
      data-slot="save-bar"
      role="region"
      aria-label={message}
      className="sticky bottom-3 z-40 mt-6 flex animate-rise flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-raised py-2.5 ps-4 pe-2.5 shadow-lg md:bottom-5"
    >
      <p className="flex items-center gap-2.5 text-sm font-medium">
        <span aria-hidden className="size-2 rounded-full bg-warning" />
        {message}
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={onDiscard} disabled={saving}>
          {discardLabel}
        </Button>
        <Button type="submit" form={form} disabled={saving} aria-busy={saving}>
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}

export interface EmptyStateProps {
  readonly title: ReactNode;
  readonly description?: ReactNode;
  /** The one obvious next step (UX §1). */
  readonly action?: ReactNode;
  /** Of what is missing; an empty tray when nothing says it better. */
  readonly icon?: ReactNode;
  /** `card` as the content of a page; `inset` inside a card that is there already. */
  readonly variant?: 'card' | 'inset';
  readonly className?: string;
}

/** What a list or section shows with nothing in it: what it is for, and what to do first. */
export function EmptyState({
  title,
  description,
  action,
  icon = <InboxIcon aria-hidden />,
  variant = 'card',
  className,
}: EmptyStateProps): JSX.Element {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center text-center',
        variant === 'card'
          ? 'gap-4 rounded-lg border border-border bg-surface-raised px-6 py-12 shadow-sm'
          : 'gap-3 px-4 py-8',
        className,
      )}
    >
      <div
        aria-hidden
        className={cn(
          'flex items-center justify-center rounded-full bg-accent-soft text-on-accent-soft',
          variant === 'card' ? 'size-12 [&_svg]:size-6' : 'size-10 [&_svg]:size-5',
        )}
      >
        {icon}
      </div>
      <div className="flex flex-col items-center gap-1">
        <p className={cn('font-semibold', variant === 'card' ? 'text-base' : 'text-sm')}>{title}</p>
        {description === undefined ? null : (
          <p className="max-w-md text-sm text-balance text-fg-muted">{description}</p>
        )}
      </div>
      {action}
    </div>
  );
}

export type BannerTone = 'info' | 'warning' | 'danger';

export interface BannerProps extends Omit<ComponentProps<'div'>, 'title'> {
  readonly tone?: BannerTone;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly action?: ReactNode;
}

const BANNER_TONES: Readonly<
  Record<BannerTone, { readonly classes: string; readonly icon: JSX.Element }>
> = {
  info: {
    classes: 'border-border bg-surface-raised [&>svg]:text-accent',
    icon: <InfoIcon aria-hidden />,
  },
  warning: {
    classes: 'border-warning/30 bg-warning-soft/60 [&>svg]:text-on-warning-soft',
    icon: <TriangleAlertIcon aria-hidden />,
  },
  danger: {
    classes: 'border-danger/30 bg-danger-soft/70 [&>svg]:text-on-danger-soft',
    icon: <CircleAlertIcon aria-hidden />,
  },
};

/**
 * A message about the whole page or section (UX §5): an error that blocks it, a warning before
 * a limit blocks, or a note. A danger banner is announced at once (`role="alert"`).
 */
export function Banner({
  tone = 'info',
  title,
  description,
  action,
  className,
  ...props
}: BannerProps): JSX.Element {
  const { classes, icon } = BANNER_TONES[tone];
  return (
    <div
      data-slot="banner"
      data-tone={tone}
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex gap-3 rounded-lg border p-4 [&>svg]:mt-px [&>svg]:size-5 [&>svg]:shrink-0',
        classes,
        className,
      )}
      {...props}
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="text-sm font-semibold">{title}</p>
        {description === undefined ? null : <p className="text-sm text-fg/85">{description}</p>}
        {action}
      </div>
    </div>
  );
}

export interface LoadingStateProps {
  /** Read to screen readers while loading: "Loading staff". */
  readonly label: string;
  /** Skeletons shaped like the content; a heading and two blocks by default. */
  readonly children?: ReactNode;
  readonly className?: string;
}

/** Skeletons in the shape of what is loading (UX §5), announced by `label`. */
export function LoadingState({ label, children, className }: LoadingStateProps): JSX.Element {
  return (
    <div
      data-slot="loading-state"
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn('flex flex-col gap-4', className)}
    >
      {children ?? (
        <>
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-64 w-full" />
        </>
      )}
    </div>
  );
}
