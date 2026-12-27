// What about a store asks for a person to look at it (security §14, P7.8.3). None of it is proof, so
// nothing here stops anybody: it only puts the store into the queue of abuse reports.

/**
 * Names that phishing pages borrow: banks and payment companies, carriers, public offices, and
 * brands with an account worth stealing. In the script of an address; Persian names are below.
 * Short or everyday words are left out: they would name half of all shops.
 */
const BORROWED_NAMES = [
  'adliran',
  'aliexpress',
  'amazon',
  'apple',
  'asanpardakht',
  'banksepah',
  'behpardakht',
  'binance',
  'digikala',
  'divar',
  'facebook',
  'google',
  'icloud',
  'instagram',
  'irancell',
  'mastercard',
  'mellat',
  'metamask',
  'microsoft',
  'nobitex',
  'parsian',
  'pasargad',
  'paypal',
  'saderat',
  'samankish',
  'shaparak',
  'snapp',
  'tejarat',
  'telegram',
  'torob',
  'visacard',
  'wallex',
  'whatsapp',
  'zarinpal',
  'zibal',
] as const;

const BORROWED_PERSIAN_NAMES = [
  'اسنپ',
  'بانک ملت',
  'بانک ملی',
  'بانک تجارت',
  'بانک صادرات',
  'بانک پاسارگاد',
  'به‌پرداخت',
  'دیجی‌کالا',
  'زرین‌پال',
  'زیبال',
  'سامانه ثنا',
  'سهام عدالت',
  'شاپرک',
  'یارانه',
] as const;

/** How digits and look-alikes stand in for letters. */
const LOOK_ALIKES: Readonly<Record<string, string>> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  $: 's',
  '@': 'a',
};

/** Words that are also fruit, a river or an everyday thing: only alone, or beside a lure. */
const EVERYDAY: ReadonlySet<string> = new Set(['amazon', 'apple']);
const LURES = /(?:account|bank|help|login|pay|secure|service|signin|support|verif|wallet)/;

/** Without spaces, joiners and the Arabic forms of two letters. */
const persianForm = (text: string): string =>
  text
    .replaceAll('ي', 'ی')
    .replaceAll('ك', 'ک')
    .replaceAll(/[\s\u200c]/g, '');

/** The name that a handle, a hostname or a store's name borrows; `null` when none. */
export function borrowedName(text: string): string | null {
  const persian = persianForm(text);
  const found = BORROWED_PERSIAN_NAMES.find((name) => persian.includes(persianForm(name)));
  if (found !== undefined) return found;
  const words = text
    .toLowerCase()
    .replaceAll(/[013457$@]/g, (sign) => LOOK_ALIKES[sign] ?? sign)
    .split(/[^a-z]+/)
    .filter((word) => word !== '');
  const joined = words.join('');
  return (
    BORROWED_NAMES.find((name) =>
      EVERYDAY.has(name)
        ? words.includes(name) && LURES.test(joined.replace(name, ''))
        : joined.includes(name),
    ) ?? null
  );
}

/** Mailboxes that anybody opens for ten minutes. */
const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  '10minutemail.com',
  '20minutemail.com',
  'burnermail.io',
  'discard.email',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'inboxkitten.com',
  'mail-temp.com',
  'mail.tm',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mintemail.com',
  'mohmal.com',
  'moakt.com',
  'mytemp.email',
  'sharklasers.com',
  'spam4.me',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempmail.com',
  'tempmail.dev',
  'tempr.email',
  'throwawaymail.com',
  'trashmail.com',
  'yopmail.com',
  'yopmail.fr',
]);

export function isDisposable(email: string): boolean {
  const labels = email
    .slice(email.lastIndexOf('@') + 1)
    .toLowerCase()
    .split('.');
  // A name under such a domain is one of its mailboxes as well.
  return labels.some((_label, index) => DISPOSABLE_DOMAINS.has(labels.slice(index).join('.')));
}

interface Counted {
  readonly failed: number;
  readonly total: number;
}

/** Cards being tried out in a store look like this: many payments, and hardly one that works. */
export const paymentsLookTried = ({ failed, total }: Counted): boolean =>
  total >= 20 && failed / total >= 0.7;

interface Returned {
  readonly sent: number;
  readonly bounced: number;
  readonly complained: number;
}

/** Above what mailbox providers put up with before they refuse the sender, and with it everyone. */
export const emailIsUnwanted = ({ bounced, complained, sent }: Returned): boolean =>
  (complained >= 3 && complained / sent > 0.003) || (bounced >= 20 && bounced / sent > 0.1);
