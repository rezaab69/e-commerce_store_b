'use client';
// A sheet over the page (P5-WP10): the wish list, a card's sizes, the size guide. A modal dialog, so the
// browser keeps focus inside, closes it with Escape and gives focus back; a press beside it closes it
// too. What it holds exists only while it is open.
import { CloseIcon } from '@sb/theme-base/kit/client';
import { type JSX, type ReactNode, useEffect, useId, useRef } from 'react';

export function Sheet({
  open,
  onClose,
  title,
  closeLabel,
  side,
  children,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly closeLabel: string;
  /** Along the page's end, or in the middle; from the bottom on a phone. */
  readonly side: 'end' | 'center';
  readonly children: ReactNode;
}): JSX.Element {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null || dialog.open === open) return;
    if (open) dialog.showModal();
    else dialog.close();
  }, [open]);
  return (
    <dialog
      ref={dialogRef}
      className="sheet"
      data-side={side}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // The backdrop belongs to the dialog; what is in it lies on its panel.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {open ? (
        <div className="sheet__panel">
          <div className="sheet__header">
            <h2 className="h4" id={titleId}>
              {title}
            </h2>
            <button type="button" className="icon-button" aria-label={closeLabel} onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          {children}
        </div>
      ) : (
        // Named also while it is closed.
        <h2 id={titleId} hidden>
          {title}
        </h2>
      )}
    </dialog>
  );
}
