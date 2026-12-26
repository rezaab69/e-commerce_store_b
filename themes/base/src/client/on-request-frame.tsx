'use client';
// A frame of another company, loaded once a shopper asks for it (storefront §14 Performance): until
// then the page shows a picture or a color and a button, and makes no request to anyone else.
import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';

export function OnRequestFrame({
  src,
  title,
  button,
  note,
  poster,
}: {
  readonly src: string;
  /** What the frame shows, for assistive technology. */
  readonly title: string;
  readonly button: string;
  /** Who is asked for it once the button is pressed. */
  readonly note: string;
  readonly poster: ReactNode;
}): JSX.Element {
  const [asked, setAsked] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    // The button that had focus is gone.
    if (asked) frameRef.current?.focus();
  }, [asked]);
  return (
    <div className="on-request">
      {asked ? (
        // Its own player's scripts need its own origin; nothing of the store's is on it.
        <iframe
          ref={frameRef}
          src={src}
          title={title}
          // eslint-disable-next-line @eslint-react/dom-no-unsafe-iframe-sandbox -- see above
          sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <>
          {poster}
          <div className="on-request__ask">
            <button
              type="button"
              className="button"
              onClick={() => {
                setAsked(true);
              }}
            >
              {button}
            </button>
            <p>{note}</p>
          </div>
        </>
      )}
    </div>
  );
}
