// The platform's own legal documents (DAT-003; P7.6.4), one file per language. They are drafts until
// counsel has read them (`legalTextsAreDrafts`), which every page that shows one says. A changed
// text gets a new version in `LEGAL_VERSIONS` of the contracts.
import en from './legal/en.json' with { type: 'json' };
import fa from './legal/fa.json' with { type: 'json' };

export interface LegalText {
  readonly title: string;
  readonly intro: string;
  readonly sections: readonly {
    readonly heading: string;
    readonly paragraphs: readonly string[];
  }[];
}

type LegalTexts = Readonly<Record<keyof typeof en, LegalText>>;

const TEXTS: ReadonlyMap<string, LegalTexts> = new Map<string, LegalTexts>([
  ['en', en],
  ['fa', fa],
]);

/** To be turned off together with the review by counsel (checklist P7.6.4). */
export const legalTextsAreDrafts = (): boolean => true;

/** The documents in the language of `locale`; in English where there is no translation. */
export function legalTexts(locale: string): LegalTexts {
  return TEXTS.get(new Intl.Locale(locale).language) ?? en;
}
