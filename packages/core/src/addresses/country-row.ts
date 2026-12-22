/** A country of `country-data.ts`, as compact as the source gives it. */
export interface CountryRow {
  /** Lines of an address: `%n` ends one; `%A` is the street, `%C` the city, `%S` the region … */
  readonly format: string;
  /** For readers who do not read the country's script, where the order differs. */
  readonly latinFormat?: string;
  /** Of `A` street, `C` city, `S` region and `Z` postal code. */
  readonly required: string;
  /** The country's language, in which its regions' names are. */
  readonly language?: string;
  /** The pattern of a whole postal code. */
  readonly postalCode?: string;
  readonly postalExample?: string;
  readonly postalLabel?: string;
  readonly cityLabel?: string;
  readonly regionLabel?: string;
  /** An envelope shows the region's code, not its name. */
  readonly printRegionCode?: boolean;
  /** `code=name=Latin name|…` */
  readonly regions?: string;
}
