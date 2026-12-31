'use client';
// What a script adds to the menus (P5-WP10): they are disclosures that open by themselves without one.
// With it, a mouse opens the wide menu's panels by resting on them, one is open at a time, and Escape, a
// press elsewhere or leaving with the keyboard closes them, and the narrow menu too.
import { type JSX, type ReactNode, useEffect, useRef } from 'react';

const OPEN_AFTER_MS = 90;
const CLOSE_AFTER_MS = 220;

/** The panels of the wide menu; the narrow menu is `.header__drawer`, with disclosures of its own. */
const PANELS = '.mega details';

export function MenuBehavior({ children }: { readonly children: ReactNode }): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const showOnly = (wanted: Element | null) => {
      for (const panel of root.querySelectorAll<HTMLDetailsElement>(PANELS))
        panel.open = panel === wanted;
    };
    const later = (work: () => void, delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(work, delay);
    };
    const panelAt = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLDetailsElement>(PANELS) : null;
    const closeAll = () => {
      showOnly(null);
      const drawer = root.querySelector<HTMLDetailsElement>('.header__drawer');
      if (drawer !== null) drawer.open = false;
    };

    const onOver = ({ pointerType, target }: PointerEvent) => {
      if (pointerType !== 'mouse') return;
      const panel = panelAt(target);
      later(
        () => {
          showOnly(panel);
        },
        panel === null ? CLOSE_AFTER_MS : OPEN_AFTER_MS,
      );
    };
    const onLeave = ({ pointerType }: PointerEvent) => {
      if (pointerType !== 'mouse') return;
      later(() => {
        showOnly(null);
      }, CLOSE_AFTER_MS);
    };
    const onClick = (event: MouseEvent) => {
      const panel = panelAt(event.target);
      if (panel === null) return;
      if (!(event.target instanceof Element) || event.target.closest('summary') === null) return;
      // The mouse that rests on it has opened it already: a press does not close it again.
      if (panel.open && event.detail > 0 && panel.matches(':hover')) {
        event.preventDefault();
      } else {
        clearTimeout(timer);
        for (const other of root.querySelectorAll<HTMLDetailsElement>(PANELS)) {
          if (other !== panel) other.open = false;
        }
      }
    };
    const onKeyDown = ({ key }: KeyboardEvent) => {
      const open =
        key === 'Escape' ? root.querySelector(':is(.mega details, .header__drawer)[open]') : null;
      if (open === null) return;
      closeAll();
      if (open.contains(document.activeElement)) open.querySelector('summary')?.focus();
    };
    const onElsewhere = ({ target }: Event) => {
      if (target instanceof Node && !root.contains(target)) closeAll();
    };
    root.addEventListener('pointerover', onOver);
    root.addEventListener('pointerleave', onLeave);
    root.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onElsewhere);
    document.addEventListener('focusin', onElsewhere);
    return () => {
      clearTimeout(timer);
      root.removeEventListener('pointerover', onOver);
      root.removeEventListener('pointerleave', onLeave);
      root.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onElsewhere);
      document.removeEventListener('focusin', onElsewhere);
    };
  }, []);
  return (
    <div className="header__start" ref={rootRef}>
      {children}
    </div>
  );
}
