'use client';
// The pictures of a product (P5-WP10): side by side on a wide screen, a strip to swipe on a phone, and
// each of them opens as large as the screen. The picture of the color picked comes first.
import { ArrowIcon, CloseIcon, useProduct } from '@sb/theme-base/kit/client';
import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';

export interface LookPicture {
  readonly id: string;
  readonly image: ReactNode;
  readonly large: ReactNode;
  /** "Enlarge image 2 of 5", in the store's language. */
  readonly label: string;
  /** "2 / 5", shown on a phone while the picture in that place is. */
  readonly place: string;
}

export interface LookGalleryLabels {
  readonly gallery: string;
  readonly close: string;
  readonly previous: string;
  readonly next: string;
}

export function LookGallery({
  pictures,
  layout,
  labels,
}: {
  readonly pictures: readonly LookPicture[];
  readonly layout: 'mosaic' | 'column';
  readonly labels: LookGalleryLabels;
}): JSX.Element | null {
  const { mediaId } = useProduct();
  const stripRef = useRef<HTMLUListElement>(null);
  const zoomRef = useRef<HTMLDialogElement>(null);
  const [place, setPlace] = useState(0);
  const [enlarged, setEnlarged] = useState<number | null>(null);
  const ordered = [
    ...pictures.filter(({ id }) => id === mediaId),
    ...pictures.filter(({ id }) => id !== mediaId),
  ];

  useEffect(() => {
    // Another color: its picture is the first of the strip, wherever the shopper had swiped to.
    stripRef.current?.scrollTo({ left: 0 });
  }, [mediaId]);
  useEffect(() => {
    if (enlarged !== null && zoomRef.current?.open === false) zoomRef.current.showModal();
  }, [enlarged]);

  if (ordered.length === 0) return null;
  const count = ordered.length;
  const turn = (by: number) => {
    setEnlarged((at) => ((at ?? 0) + by + count) % count);
  };
  const shownLarge = enlarged === null ? undefined : ordered[enlarged];
  return (
    <div className="look-gallery" data-layout={layout} role="group" aria-label={labels.gallery}>
      <ul
        className="look-gallery__strip"
        ref={stripRef}
        onScroll={({ currentTarget: { scrollLeft, clientWidth } }) => {
          // Negative where the page runs from right to left.
          setPlace(Math.round(Math.abs(scrollLeft) / Math.max(1, clientWidth)));
        }}
      >
        {ordered.map((picture, index) => (
          <li key={picture.id}>
            <button
              type="button"
              className="media look-gallery__picture"
              aria-label={picture.label}
              onClick={() => {
                setEnlarged(index);
              }}
            >
              {picture.image}
            </button>
          </li>
        ))}
      </ul>
      {count < 2 ? null : (
        <p className="look-gallery__place" aria-hidden="true">
          {pictures[place]?.place}
        </p>
      )}
      <dialog
        ref={zoomRef}
        className="look-zoom"
        aria-label={labels.gallery}
        onClose={() => {
          setEnlarged(null);
        }}
        onKeyDown={({ key }) => {
          const isRtl = document.documentElement.dir === 'rtl';
          if (count < 2) return;
          if (key === (isRtl ? 'ArrowLeft' : 'ArrowRight')) turn(1);
          if (key === (isRtl ? 'ArrowRight' : 'ArrowLeft')) turn(-1);
        }}
      >
        {shownLarge === undefined ? null : (
          <>
            <div className="look-zoom__picture">{shownLarge.large}</div>
            <button
              type="button"
              className="icon-button look-zoom__close"
              aria-label={labels.close}
              onClick={() => {
                zoomRef.current?.close();
              }}
            >
              <CloseIcon />
            </button>
            {count < 2 ? null : (
              <div className="look-zoom__turn">
                <button
                  type="button"
                  className="icon-button look-zoom__previous"
                  aria-label={labels.previous}
                  onClick={() => {
                    turn(-1);
                  }}
                >
                  <ArrowIcon />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={labels.next}
                  onClick={() => {
                    turn(1);
                  }}
                >
                  <ArrowIcon />
                </button>
              </div>
            )}
          </>
        )}
      </dialog>
    </div>
  );
}
