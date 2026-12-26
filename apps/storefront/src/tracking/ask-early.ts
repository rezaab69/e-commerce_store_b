// Asks for consent with the page's first paint (P6.5.1; NFR-PERF-01). The question is in every page as
// the server sends it, hidden, since the page is the same for everybody; a few lines beside it show
// it where `isOpen` would, before the page's scripts have loaded. Shown by them instead, it would be
// the last large thing to appear on a phone. An answer given before they run is kept for them.
import {
  CONSENT_COOKIE,
  OPT_IN_ZONES,
  OPT_OUT,
  QUESTION_VERSION,
  type Tracking,
} from './consent.ts';

export const QUESTION_ID = 'sb-consent';

/** The values of the question's buttons. */
export const ANSWERS = { all: 'all', none: 'none', choose: 'choose' } as const;

const ANSWERED = `(?:^|;\\s*)${CONSENT_COOKIE}=${String(QUESTION_VERSION)}\\.[01]{2}\\.[0-9a-f-]{36}\\s*(?:;|$)`;

/** Whether the browser's time zone is one where nobody has to be asked, as an expression. */
const ELSEWHERE =
  `(function(){try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone;` +
  `return !!z&&${String(OPT_OUT)}.test(z)&&` +
  `${JSON.stringify(` ${[...OPT_IN_ZONES].join(' ')} `)}.indexOf(" "+z+" ")<0}catch(e){return false}})()`;

/** Made of this module's own constants: nothing of a store or a visitor is in it. */
export function askEarlyScript(mode: Tracking['consent']): string {
  return (
    `(function(){var s=document.getElementById(${JSON.stringify(QUESTION_ID)});` +
    `if(!s||navigator.globalPrivacyControl===true||` +
    `new RegExp(${JSON.stringify(ANSWERED)}).test(document.cookie)` +
    `${mode === 'everywhere' ? '' : `||${ELSEWHERE}`})return;` +
    `s.hidden=false;s.onclick=function(e){var b=e.target.closest("button");if(!b)return;` +
    `s.dataset.pressed=b.value;if(b.value!==${JSON.stringify(ANSWERS.choose)})s.hidden=true}})()`
  );
}
