'use client';
// The question (SFR-011; P6.5.1): a panel at the foot of the page that covers no more than it must,
// with refusing as easy as accepting, and nothing chosen beforehand. It does not trap the page: a
// visitor may go on without an answer, and is then not measured. The page keeps as much
// room free at its end, so that the footer can be read and used above the question.
import { type JSX, useEffect, useEffectEvent, useId, useRef, useState } from 'react';

import { ANSWERS, QUESTION_ID } from './ask-early.ts';
import type { Choice } from './consent.ts';
import { COOKIES_OF_PIXELS } from './pixel-cookies.ts';

export interface ConsentTexts {
  readonly title: string;
  readonly description: string;
  readonly acceptAll: string;
  readonly refuseAll: string;
  readonly choose: string;
  readonly save: string;
  readonly close: string;
  readonly reopen: string;
  readonly necessary: string;
  readonly necessaryHelp: string;
  readonly analytics: string;
  readonly analyticsHelp: string;
  readonly marketing: string;
  readonly marketingHelp: string;
  /** The address of the privacy policy, for a store that has one. */
  readonly policy: { readonly href: string; readonly text: string } | null;
}

const STYLE = `
.sb-consent{position:fixed;inset-inline:0;inset-block-end:0;z-index:2147483000;padding:1rem;
background:Canvas;color:CanvasText;border-block-start:1px solid GrayText;box-shadow:0 -4px 24px rgb(0 0 0/.18);
max-block-size:85vh;overflow-y:auto;font-size:1rem;line-height:1.5}
.sb-consent[hidden]{display:none}
.sb-consent>div{max-inline-size:60rem;margin-inline:auto;display:grid;gap:.75rem}
.sb-consent h2{margin:0;font-size:1.125rem}
.sb-consent p{margin:0}
.sb-consent a{color:inherit}
.sb-consent label{display:grid;grid-template-columns:auto 1fr;gap:0 .75rem;align-items:start;padding-block:.25rem}
.sb-consent label input{inline-size:1.25rem;block-size:1.25rem;margin-block-start:.125rem}
.sb-consent label small{grid-column:2;font-size:.875rem}
.sb-consent__actions{display:flex;flex-wrap:wrap;gap:.5rem}
.sb-consent__actions button{min-block-size:2.75rem;padding-inline:1.25rem;border:1px solid CanvasText;border-radius:.375rem;
background:CanvasText;color:Canvas;font:inherit;font-weight:600;cursor:pointer}
.sb-consent__actions button.sb-quiet{background:Canvas;color:CanvasText}
.sb-consent button:focus-visible,.sb-consent input:focus-visible,.sb-consent a:focus-visible,.sb-consent h2:focus-visible{outline:3px solid Highlight;outline-offset:2px}
`;

/** Cookies pixels left here, once their category is refused. */
function forgetPixels(): void {
  const host = location.hostname;
  const names = document.cookie
    .split(';')
    .map((part) => part.trim().split('=')[0] ?? '')
    .filter((name) => COOKIES_OF_PIXELS.test(name));
  for (const name of names) {
    // On this host, and on the domains above it, where these services prefer to keep them.
    const parts = host.split('.');
    const domains = parts.slice(0, -1).map((_, index) => parts.slice(index).join('.'));
    for (const domain of ['', ...domains.map((each) => `; Domain=${each}`)]) {
      document.cookie = `${name}=; Path=/; Max-Age=0${domain}`;
    }
  }
}

export function ConsentDialog({
  texts,
  isShown,
  isReopened,
  chosen,
  onChoose,
  onClose,
}: {
  readonly texts: ConsentTexts;
  /** It is in every page, hidden: see `ask-early.ts`. */
  readonly isShown: boolean;
  /** Opened by the visitor, to change what they chose: it takes the focus then. */
  readonly isReopened: boolean;
  readonly chosen: Choice | null;
  readonly onChoose: (choice: Omit<Choice, 'id'>) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const id = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [isDetailed, setIsDetailed] = useState(isReopened);
  const [analytics, setAnalytics] = useState(chosen?.analytics ?? false);
  const [marketing, setMarketing] = useState(chosen?.marketing ?? false);
  useEffect(() => {
    if (isReopened) headingRef.current?.focus();
  }, [isReopened]);
  const answer = (choice: Omit<Choice, 'id'>) => {
    if (!choice.analytics || !choice.marketing) forgetPixels();
    onChoose(choice);
  };
  const answerEarly = useEffectEvent((pressed: string | undefined) => {
    if (pressed === ANSWERS.all) answer({ analytics: true, marketing: true });
    else if (pressed === ANSWERS.none) answer({ analytics: false, marketing: false });
    else if (pressed === ANSWERS.choose) setIsDetailed(true);
  });
  useEffect(() => {
    // What was pressed before this ran; from here on the buttons are React's.
    const section = sectionRef.current;
    if (section === null) return;
    section.onclick = null;
    answerEarly(section.dataset.pressed);
    delete section.dataset.pressed;
  }, []);
  useEffect(() => {
    const section = sectionRef.current;
    if (!isShown || section === null) return;
    const { style } = document.body;
    const observer = new ResizeObserver(() => {
      style.paddingBlockEnd = `${String(section.offsetHeight)}px`;
    });
    observer.observe(section);
    return () => {
      observer.disconnect();
      style.paddingBlockEnd = '';
    };
  }, [isShown]);
  const box = (
    name: string,
    help: string,
    isChecked: boolean,
    onChange: ((isChecked: boolean) => void) | null,
  ) => (
    <label>
      <input
        type="checkbox"
        checked={isChecked}
        disabled={onChange === null}
        onChange={(event) => onChange?.(event.target.checked)}
      />
      <span>{name}</span>
      <small>{help}</small>
    </label>
  );
  return (
    <>
      {/* Named, so that React puts it in the head: in the page's body it would take room in what is
          sent at once, which is the sections' (`render/sections.tsx`). */}
      <style href="sb-consent" precedence="sb-consent">
        {STYLE}
      </style>
      <section
        ref={sectionRef}
        id={QUESTION_ID}
        className="sb-consent"
        hidden={!isShown}
        // The script beside it may have shown it already.
        suppressHydrationWarning
        role="dialog"
        aria-modal="false"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
      >
        <div>
          <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1}>
            {texts.title}
          </h2>
          <p id={`${id}-text`}>
            {texts.description}{' '}
            {texts.policy === null ? null : <a href={texts.policy.href}>{texts.policy.text}</a>}
          </p>
          {isDetailed ? (
            <div>
              {box(texts.necessary, texts.necessaryHelp, true, null)}
              {box(texts.analytics, texts.analyticsHelp, analytics, setAnalytics)}
              {box(texts.marketing, texts.marketingHelp, marketing, setMarketing)}
            </div>
          ) : null}
          <div className="sb-consent__actions">
            <button
              type="button"
              value={ANSWERS.all}
              onClick={() => {
                answer({ analytics: true, marketing: true });
              }}
            >
              {texts.acceptAll}
            </button>
            <button
              type="button"
              value={ANSWERS.none}
              onClick={() => {
                answer({ analytics: false, marketing: false });
              }}
            >
              {texts.refuseAll}
            </button>
            {isDetailed ? (
              <button
                type="button"
                className="sb-quiet"
                onClick={() => {
                  answer({ analytics, marketing });
                }}
              >
                {texts.save}
              </button>
            ) : (
              <button
                type="button"
                className="sb-quiet"
                value={ANSWERS.choose}
                onClick={() => {
                  setIsDetailed(true);
                }}
              >
                {texts.choose}
              </button>
            )}
            {isReopened ? (
              <button type="button" className="sb-quiet" onClick={onClose}>
                {texts.close}
              </button>
            ) : null}
          </div>
        </div>
      </section>
    </>
  );
}
