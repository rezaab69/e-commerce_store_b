// The parts every admin page is built from (UX §5, §6.1): its header, the sticky save bar of an
// edit page, and the states a page or section shows when empty, loading or failed.
import { CircleAlertIcon, InfoIcon, TriangleAlertIcon } from 'lucide-react';
import type { ComponentProps, JSX, ReactNode } from 'react';

import { cn } from '../cn.ts';
import { Button } from './button.tsx';
import { Skeleton } from './skeleton.tsx';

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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold break-words">{title}</h1>
          {description === undefined ? null : <p className="text-fg-muted">{description}</p>}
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
      className="sticky bottom-0 z-40 -mx-4 mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-raised px-4 py-3 shadow-lg md:-mx-6 md:px-6"
    >
      <p className="text-sm font-medium">{message}</p>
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
  readonly icon?: ReactNode;
  readonly className?: string;
}

/** What a list or section shows with nothing in it: what it is for, and what to do first. */
export function EmptyState({
  title,
  description,
  action,
  icon,
  className,
}: EmptyStateProps): JSX.Element {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-10 text-center',
        className,
      )}
    >
      {icon === undefined ? null : (
        <div aria-hidden className="text-fg-muted [&_svg]:size-8">
          {icon}
        </div>
      )}
      <p className="text-base font-semibold">{title}</p>
      {description === undefined ? null : (
        <p className="max-w-prose text-sm text-fg-muted">{description}</p>
      )}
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
  info: { classes: 'border-border', icon: <InfoIcon aria-hidden /> },
  warning: { classes: 'border-warning', icon: <TriangleAlertIcon aria-hidden /> },
  danger: { classes: 'border-danger', icon: <CircleAlertIcon aria-hidden /> },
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
        'flex gap-3 rounded-lg border border-s-4 bg-surface-raised p-4 [&>svg]:mt-0.5 [&>svg]:size-5 [&>svg]:shrink-0',
        classes,
        className,
      )}
      {...props}
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="text-sm font-semibold">{title}</p>
        {description === undefined ? null : <p className="text-sm text-fg-muted">{description}</p>}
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
          <Skeleton className="h-24 w-full max-w-xl" />
          <Skeleton className="h-24 w-full max-w-xl" />
        </>
      )}
    </div>
  );
}
