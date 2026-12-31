'use client';
// The heart on a piece and the list behind the heart in the header (P5-WP10). Public pages are the same
// for everyone, so both begin empty and follow the shopper's own browser once the page is in it.
import { type JSX, type ReactNode, useId, useRef, useState } from 'react';

import { HeartIcon } from '../components/icons.tsx';
import { shownNumber } from './numbers.ts';
import { Sheet } from './sheet.tsx';
import { toggleWish, useWishes, type WishedPiece } from './wishlist-store.ts';

/** Saves a piece, or takes it off the list. `label` names the piece: "Save Silk dress". */
export function WishButton({
  piece,
  label,
}: {
  readonly piece: WishedPiece;
  readonly label: string;
}): JSX.Element {
  const isSaved = useWishes().some(({ id }) => id === piece.id);
  return (
    <button
      type="button"
      className="wish icon-button"
      aria-pressed={isSaved}
      aria-label={label}
      onClick={() => {
        toggleWish(piece);
      }}
    >
      <HeartIcon />
    </button>
  );
}

export interface WishlistLabels {
  readonly title: string;
  readonly open: string;
  readonly close: string;
  readonly empty: string;
  readonly remove: string;
  /** That the list is this browser's only. */
  readonly note: string;
}

/** The header's heart, with how many pieces are on the list, which it opens. */
export function Wishlist({
  labels,
  emptyAction,
}: {
  readonly labels: WishlistLabels;
  readonly emptyAction: ReactNode;
}): JSX.Element {
  const wishes = useWishes();
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  return (
    <>
      <button
        type="button"
        className="icon-button wishlist-link"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
        }}
      >
        <HeartIcon />
        <span className="visually-hidden">{labels.open}</span>
        {wishes.length === 0 ? null : (
          <>
            {' '}
            <span className="cart-count wishlist-link__count">{shownNumber(wishes.length)}</span>
          </>
        )}
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={labels.title}
        closeLabel={labels.close}
        side="end"
      >
        <div className="wishlist" ref={listRef} tabIndex={-1}>
          {wishes.length === 0 ? (
            <>
              <p>{labels.empty}</p>
              {emptyAction}
            </>
          ) : (
            <>
              <ul className="wishlist__pieces">
                {wishes.map((piece) => (
                  <li key={piece.id} className="wishlist__piece">
                    <span className="wishlist__picture">
                      {piece.image === null ? null : (
                        <img src={piece.image} alt="" loading="lazy" />
                      )}
                    </span>
                    <a href={piece.href} id={`${id}-${piece.id}`}>
                      {piece.title}
                    </a>
                    <button
                      type="button"
                      className="text-button"
                      aria-labelledby={`${id}-${piece.id}-remove ${id}-${piece.id}`}
                      onClick={() => {
                        toggleWish(piece);
                        // The button pressed goes with its piece: focus stays in the list.
                        listRef.current?.focus();
                      }}
                    >
                      <span id={`${id}-${piece.id}-remove`}>{labels.remove}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="wishlist__note">{labels.note}</p>
            </>
          )}
        </div>
      </Sheet>
    </>
  );
}
