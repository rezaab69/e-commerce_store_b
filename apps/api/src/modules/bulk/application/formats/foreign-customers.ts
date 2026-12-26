// The customer exports of Shopify and WooCommerce (DAT-001; P6-WP10): one row per customer, turned
// into a row of this platform's own customer CSV, which is read and checked as any import's. An
// address the platform cannot take, because the export has no street or its region is not known, is
// not a reason to lose the customer: it is kept in the note, where the merchant finds it. What they
// agreed to is taken as the file says it, and never made up: WooCommerce's says nothing of it.
import {
  CUSTOMER_FIELD_COLUMNS,
  type CustomerImportField,
  type ImportColumn,
  type ImportSource,
} from '@sb/contracts';
import {
  addressIssues,
  findRegion,
  normalizeAddress,
  type PostalAddress,
} from '@sb/core/addresses';

import type { CsvRow } from '../../domain/csv.ts';
import { type CustomerColumn, PHONE, TAG_MAX_LENGTH } from './customer-csv.ts';
import { type ForeignIssue, ForeignTable } from './foreign-table.ts';
import { latinDigits, ownCell, plainName, unique } from '../../domain/foreign-values.ts';

/** WooCommerce's own codes of the provinces of Iran, by the ISO 3166-2 ones used here. */
const IRAN: Readonly<Record<string, string>> = {
  EAZ: '03',
  WAZ: '04',
  ADL: '24',
  ESF: '10',
  ABZ: '30',
  ILM: '16',
  BHR: '18',
  THR: '23',
  CHB: '14',
  SKH: '29',
  RKH: '09',
  NKH: '28',
  KHZ: '06',
  ZJN: '19',
  SMN: '20',
  SBN: '11',
  FRS: '07',
  GZN: '26',
  QHM: '25',
  KRD: '12',
  KRN: '08',
  KRH: '05',
  KBD: '17',
  GLS: '27',
  GIL: '01',
  LRS: '15',
  MZN: '02',
  MKZ: '00',
  HRZ: '22',
  HDN: '13',
  YZD: '21',
};

/** The region as this platform codes it; what is not known comes back as it is. */
function regionOf(countryCode: string, text: string): string {
  const own = countryCode === 'IR' ? (IRAN[text.toUpperCase()] ?? text) : text;
  // Some countries' codes carry the country's own in front: `TR34`, `BD-05`.
  const bare = own.toUpperCase().startsWith(countryCode) ? own.slice(2).replace(/^-/u, '') : own;
  return (findRegion(countryCode, own) ?? findRegion(countryCode, bare))?.code ?? own;
}

/** A name in one piece: its last word is taken as the family name. */
function namesOf(full: string): readonly [first: string, last: string] {
  const words = full.split(/\s+/u).filter((word) => word !== '');
  return words.length < 2
    ? [words.join(' '), '']
    : [words.slice(0, -1).join(' '), words.at(-1) ?? ''];
}

export interface ForeignCustomer {
  /** The columns of the own format this row has, and the row of them. */
  readonly header: readonly CustomerColumn[];
  readonly row: CsvRow;
  readonly notices: readonly ForeignIssue[];
}

export class ForeignCustomers {
  readonly table: ForeignTable;
  readonly #source: ImportSource;

  constructor(columns: readonly ImportColumn[], source: ImportSource) {
    this.table = new ForeignTable(columns);
    this.#source = source;
  }

  /** The file's column that a column of the own format was filled from. */
  columnOf(column: string | null): string | null {
    const field = Object.entries(CUSTOMER_FIELD_COLUMNS).find(([, name]) => name === column)?.[0];
    return field === undefined ? null : this.table.columnName(field as CustomerImportField);
  }

  read(row: CsvRow): ForeignCustomer {
    const text = (field: CustomerImportField): string => this.table.text(row, field);
    const notices: ForeignIssue[] = [];
    const notes = text('note') === '' ? [] : [text('note')];
    const since = text('customerSince').slice(0, 10);
    if (since !== '') notes.push(`Customer since: ${since}`);
    const cells = new Map<CustomerColumn, string>();
    const set = (field: keyof typeof CUSTOMER_FIELD_COLUMNS, value: string): void => {
      if (value !== '' || this.table.has(field)) cells.set(CUSTOMER_FIELD_COLUMNS[field], value);
    };
    set('email', text('email'));

    const [first, last] = namesOf(plainName(text('fullName')));
    const [firstName, lastName] =
      text('firstName') === '' && text('lastName') === ''
        ? [first, last]
        : [text('firstName'), text('lastName')];
    set('firstName', firstName);
    set('lastName', lastName);

    const phoneOf = (field: 'phone' | 'addressPhone'): string => {
      const phone = latinDigits(text(field));
      if (PHONE.test(phone)) return phone;
      notes.push(`Phone: ${phone}`);
      notices.push({ line: row.line, field, message: 'Kept in the note: not a phone number.' });
      return '';
    };
    const addressPhone = phoneOf('addressPhone');
    const phone = phoneOf('phone') || addressPhone;
    set('phone', phone);
    set('acceptsMarketing', text('acceptsMarketing'));

    const tags = unique(
      text('tags')
        .split(',')
        // No customer is free of tax here by themselves; the tag tells the merchant who was.
        .concat(this.table.flag(row, 'taxExempt') === true ? 'tax exempt' : [])
        .map((tag) => tag.trim())
        .filter((tag) => tag !== ''),
    );
    const short = tags.filter((tag) => tag.length <= TAG_MAX_LENGTH);
    if (short.length < tags.length) {
      notices.push({
        line: row.line,
        field: 'tags',
        message: `Not carried over: tags of more than ${String(TAG_MAX_LENGTH)} characters.`,
      });
    }
    set('tags', short.join(', '));

    const address = this.#address(row, notices, notes);
    if (address !== null) {
      set('addressFirstName', firstName);
      set('addressLastName', lastName);
      set('company', text('company'));
      for (const field of [
        'address1',
        'address2',
        'city',
        'regionCode',
        'postalCode',
        'countryCode',
      ] as const) {
        set(field, address[field]);
      }
      set('addressPhone', addressPhone);
    }
    set('note', notes.join('\n'));
    const header = [...cells.keys()];
    return {
      header,
      row: { line: row.line, fields: header.map((column) => ownCell(cells.get(column) ?? '')) },
      notices,
    };
  }

  /** The address, when the platform can take it; otherwise what there is of it goes to the note. */
  #address(row: CsvRow, notices: ForeignIssue[], notes: string[]): PostalAddress | null {
    const text = (field: CustomerImportField): string => this.table.text(row, field);
    const countryCode = text('countryCode').toUpperCase();
    const region = text('regionCode');
    const given = [
      text('company'),
      text('address1'),
      text('address2'),
      text('city'),
      region,
      text('postalCode'),
    ].filter((part) => part !== '');
    // A country alone says where somebody is, not where to send anything.
    if (given.length === 0) return null;
    if (/^[A-Z]{2}$/u.test(countryCode)) {
      const address = normalizeAddress({
        address1: text('address1'),
        address2: text('address2'),
        city: text('city'),
        regionCode: this.#source === 'woocommerce' ? regionOf(countryCode, region) : region,
        postalCode: latinDigits(text('postalCode')),
        countryCode,
      });
      if (addressIssues(address).length === 0) return address;
    }
    notes.push(`Address: ${[...given, countryCode].filter((part) => part !== '').join(', ')}`);
    notices.push({
      line: row.line,
      field: this.table.has('address1') ? 'address1' : null,
      message: 'The address is not complete enough to send to: kept in the note.',
    });
    return null;
  }
}
