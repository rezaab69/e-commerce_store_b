import { CircleAlertIcon, CircleCheckIcon, InfoIcon, XIcon } from 'lucide-react';
import { Direction, Toast as ToastPrimitive } from 'radix-ui';
import { createContext, type JSX, type ReactNode, use, useCallback, useRef, useState } from 'react';

import { cn } from '../cn.ts';

export type ToastTone = 'info' | 'success' | 'danger';

export interface ToastInput {
  /** What happened, from the message catalog: "Product saved". */
  readonly title: string;
  /** What to do next, when there is something to do (UX §5). */
  readonly description?: string;
  readonly tone?: ToastTone;
}

interface ShownToast extends ToastInput {
  readonly id: number;
}

type ShowToast = (toast: ToastInput) => void;

const ToastContext = createContext<ShowToast | null>(null);

export interface ToastProviderProps {
  readonly children: ReactNode;
  /** The accessible name of each toast's close button. */
  readonly closeLabel: string;
  /** The name of the notification region; `{hotkey}` is replaced by the key that focuses it. */
  readonly regionLabel: string;
  /** What screen readers hear before each toast's text: "Notification". */
  readonly toastLabel: string;
}

const TONE_CLASSES: Readonly<Record<ToastTone, string>> = {
  info: 'border-border',
  success: 'border-success/40',
  danger: 'border-danger/40',
};

const TONE_ICONS: Readonly<Record<ToastTone, JSX.Element>> = {
  info: <InfoIcon aria-hidden className="size-5 shrink-0 text-fg-muted" />,
  success: <CircleCheckIcon aria-hidden className="size-5 shrink-0 text-success" />,
  danger: <CircleAlertIcon aria-hidden className="size-5 shrink-0 text-danger" />,
};

/** Shows the toasts requested through `useToast`, in a region announced to screen readers. */
export function ToastProvider({
  children,
  closeLabel,
  regionLabel,
  toastLabel,
}: ToastProviderProps): JSX.Element {
  const [toasts, setToasts] = useState<readonly ShownToast[]>([]);
  const lastIdRef = useRef(0);
  const direction = Direction.useDirection();

  const show = useCallback<ShowToast>((toast) => {
    lastIdRef.current += 1;
    const id = lastIdRef.current;
    setToasts((current) => [...current, { ...toast, id }]);
  }, []);

  return (
    <ToastContext value={show}>
      <ToastPrimitive.Provider
        label={toastLabel}
        swipeDirection={direction === 'rtl' ? 'left' : 'right'}
      >
        {children}
        {toasts.map((toast) => (
          <ToastPrimitive.Root
            key={toast.id}
            type={toast.tone === 'danger' ? 'foreground' : 'background'}
            onOpenChange={(open) => {
              if (!open) setToasts((current) => current.filter(({ id }) => id !== toast.id));
            }}
            data-slot="toast"
            className={cn(
              'relative flex items-start gap-3 rounded-lg border bg-surface-raised p-4 pe-11 text-fg shadow-lg data-[state=open]:animate-rise',
              TONE_CLASSES[toast.tone ?? 'info'],
            )}
          >
            {TONE_ICONS[toast.tone ?? 'info']}
            <div className="grid min-w-0 gap-1">
              <ToastPrimitive.Title className="text-sm font-semibold">
                {toast.title}
              </ToastPrimitive.Title>
              {toast.description === undefined ? null : (
                <ToastPrimitive.Description className="text-sm text-fg-muted">
                  {toast.description}
                </ToastPrimitive.Description>
              )}
            </div>
            <ToastPrimitive.Close
              aria-label={closeLabel}
              className="absolute end-2 top-2.5 inline-flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-surface-sunken hover:text-fg pointer-coarse:size-11"
            >
              <XIcon aria-hidden className="size-4" />
            </ToastPrimitive.Close>
          </ToastPrimitive.Root>
        ))}
        <ToastPrimitive.Viewport
          label={regionLabel}
          className="fixed end-0 bottom-0 z-50 flex max-h-dvh w-full flex-col gap-2 p-4 sm:max-w-sm"
        />
      </ToastPrimitive.Provider>
    </ToastContext>
  );
}

/**
 * Shows a toast: the feedback for a success, or for an error that does not block the screen
 * (UX §5).
 *
 * @throws {Error} outside a `ToastProvider`.
 */
export function useToast(): ShowToast {
  const show = use(ToastContext);
  if (show === null) throw new Error('useToast needs a ToastProvider above it');
  return show;
}
