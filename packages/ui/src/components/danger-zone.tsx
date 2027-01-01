import { TriangleAlertIcon } from 'lucide-react';
import { type JSX, type ReactNode, useId } from 'react';

export interface DangerZoneProps {
  readonly title: string;
  readonly children: ReactNode;
  /** The button that begins it. */
  readonly action: ReactNode;
}

/** The last part of a settings page: what cannot be undone, set apart by its border. */
export function DangerZone({ title, children, action }: DangerZoneProps): JSX.Element {
  const id = useId();
  return (
    <section
      data-slot="danger-zone"
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-lg border border-danger bg-surface-raised p-4 shadow-sm md:p-6"
    >
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold text-danger">
        <TriangleAlertIcon aria-hidden className="size-5 shrink-0" />
        {title}
      </h2>
      {children}
      <div>{action}</div>
    </section>
  );
}
