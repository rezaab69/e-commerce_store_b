// Every catalog at once, for servers. A module of its own, so that a browser bundle which does not
// use `MESSAGES` leaves the translations out (NFR-PERF-05).
import { type Messages, SOURCE_MESSAGES, type SupportedLocale } from './catalog.ts';
import fa from './messages/fa.json' with { type: 'json' };

export const MESSAGES: Readonly<Record<SupportedLocale, Messages>> = Object.freeze({
  en: SOURCE_MESSAGES,
  fa,
});
