// The customer CSV (CUS-005; P6.1.3), documented in the bulk module's README: one row per customer,
// known by email, with the consent to marketing, its time and its source, and the default address.
// A column that is not there leaves its field as it is; one that is there and empty clears it. An
// export writes the same columns and three that an import does not read.
import { CUSTOMER_CSV_COLUMNS } from '@sb/contracts';
import { err, ok, type Result } from '@sb/core';
import { canonicalLocale } from '@sb/i18n';

import type { CustomerImport, ExportedCustomer } from '../../../customers/index.ts';
import type { CsvRow } from '../../domain/csv.ts';
import { booleanOf, decimalOf, escapeCell, unescapeCell } from '../../domain/csv-values.ts';

export const CUSTOMER_COLUMNS = CUSTOMER_CSV_COLUMNS;

export type CustomerColumn = (typeof CUSTOMER_COLUMNS)[number];

const BY_NAME = new Map<string, CustomerColumn>(
  CUSTOMER_COLUMNS.map((column) => [column.toLowerCase(), column]),
);

export interface CustomerHeader {
  readonly index: ReadonlyMap<CustomerColumn, number>;
}

export interface CustomerIssue {
  readonly line: number;
  readonly column: CustomerColumn;
  readonly message: string;
}

export interface CustomerRow {
  readonly line: number;
  readonly customer: CustomerImport;
}

export function customerHeader(
  fields: readonly (string | null)[],
): { ok: true; value: CustomerHeader } | { ok: false; error: string } {
  const index = new Map<CustomerColumn, number>();
  const unknown: string[] = [];
  for (const [position, field] of fields.entries()) {
    // Left out by the merchant.
    if (field === null) continue;
    const column = BY_NAME.get(field.trim().toLowerCase());
    if (column === undefined) unknown.push(field.trim());
    else if (index.has(column)) {
      return { ok: false, error: `The column "${column}" is there twice.` };
    } else index.set(column, position);
  }
  if (unknown.length > 0) {
    return {
      ok: false,
      error: `Unknown columns: ${unknown.map((name) => `"${name}"`).join(', ')}.`,
    };
  }
  if (!index.has('Email')) return { ok: false, error: 'The column "Email" is required.' };
  return { ok: true, value: { index } };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE = /^(?:\+?[0-9 ().-]*[0-9])?$/;
const SOURCES = [
  'checkout',
  'account',
  'newsletter',
  'admin',
  'import',
  'email_link',
  'complaint',
] as const;

/** The longest text of each column, as the API takes it (`@sb/contracts` customers). */
const LIMITS: Readonly<Partial<Record<CustomerColumn, number>>> = Object.freeze({
  Email: 254,
  'First Name': 100,
  'Last Name': 100,
  Phone: 30,
  Note: 5_000,
  'Address First Name': 100,
  'Address Last Name': 100,
  Company: 200,
  'Address 1': 200,
  'Address 2': 200,
  City: 100,
  'Region Code': 100,
  'Postal Code': 20,
  'Address Phone': 30,
});

const TAGS_MAX = 50;
export const TAG_MAX_LENGTH = 40;

const ADDRESS_COLUMNS = [
  'Company',
  'Address 1',
  'Address 2',
  'City',
  'Region Code',
  'Postal Code',
  'Country Code',
] as const;

export function readCustomerRow(
  header: CustomerHeader,
  row: CsvRow,
  now: Date,
): Result<CustomerRow, CustomerIssue[]> {
  const issues: CustomerIssue[] = [];
  const issue = (column: CustomerColumn, message: string): void => {
    issues.push({ line: row.line, column, message });
  };
  /** `undefined` when the file does not have the column. */
  const cell = (column: CustomerColumn): string | undefined => {
    const position = header.index.get(column);
    if (position === undefined) return undefined;
    const text = unescapeCell(row.fields[position] ?? '').trim();
    const limit = LIMITS[column];
    if (limit !== undefined && text.length > limit) {
      issue(column, `At most ${String(limit)} characters.`);
    }
    return text;
  };
  const text = (column: CustomerColumn): string => cell(column) ?? '';

  const email = text('Email');
  if (email === '') issue('Email', 'The email is required.');
  else if (!EMAIL.test(email)) issue('Email', 'An email address, such as name@example.com.');

  const [firstName, lastName, note] = [cell('First Name'), cell('Last Name'), cell('Note')];
  const phone = cell('Phone');
  if (phone !== undefined && !PHONE.test(phone)) {
    issue('Phone', 'Use digits, spaces and + ( ) . - only.');
  }

  const locale = cell('Language');
  if (locale !== undefined && locale !== '' && canonicalLocale(locale) === null) {
    issue('Language', 'A language tag, such as en or fa.');
  }

  const tags = cell('Tags')
    ?.split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '');
  if (tags !== undefined) {
    if (tags.length > TAGS_MAX || tags.some((tag) => tag.length > TAG_MAX_LENGTH)) {
      issue('Tags', 'At most 50 tags of 40 characters.');
    } else if (new Set(tags.map((tag) => tag.toLowerCase())).size < tags.length) {
      issue('Tags', 'Each tag may appear once.');
    }
  }

  const consent = consentOf({ cell, issue, now });
  const address = ADDRESS_COLUMNS.some((column) => text(column) !== '')
    ? {
        firstName: text('Address First Name') || text('First Name'),
        lastName: text('Address Last Name') || text('Last Name'),
        company: text('Company'),
        address1: text('Address 1'),
        address2: text('Address 2'),
        city: text('City'),
        regionCode: text('Region Code'),
        postalCode: text('Postal Code'),
        countryCode: text('Country Code').toUpperCase(),
        phone: text('Address Phone'),
      }
    : undefined;
  if (address !== undefined && !/^[A-Z]{2}$/.test(address.countryCode)) {
    issue('Country Code', 'An address needs its country as two letters, such as IR.');
  }
  if (address !== undefined && !PHONE.test(address.phone)) {
    issue('Address Phone', 'Use digits, spaces and + ( ) . - only.');
  }

  if (issues.length > 0) return err(issues);
  return ok({
    line: row.line,
    customer: {
      email,
      ...(firstName === undefined ? {} : { firstName }),
      ...(lastName === undefined ? {} : { lastName }),
      ...(phone === undefined ? {} : { phone }),
      ...(locale === undefined || locale === '' ? {} : { locale }),
      ...(consent === undefined ? {} : { consent }),
      ...(tags === undefined ? {} : { tags }),
      ...(note === undefined ? {} : { note }),
      ...(address === undefined ? {} : { address }),
    },
  });
}

/** The consent of the row; `undefined` when the file says nothing of it. */
function consentOf({
  cell,
  issue,
  now,
}: {
  readonly cell: (column: CustomerColumn) => string | undefined;
  readonly issue: (column: CustomerColumn, message: string) => void;
  readonly now: Date;
}): CustomerImport['consent'] {
  const given = cell('Accepts Marketing');
  if (given === undefined || given === '') return undefined;
  const accepted = booleanOf(given);
  if (accepted === null) {
    issue('Accepts Marketing', 'true or false.');
    return undefined;
  }
  const at = cell('Marketing Consent At') ?? '';
  const changedAt = at === '' ? null : new Date(at);
  if (changedAt !== null && (Number.isNaN(changedAt.getTime()) || changedAt > now)) {
    issue('Marketing Consent At', 'A moment in the past, such as 2026-05-31T09:30:00Z.');
    return undefined;
  }
  const named = (cell('Marketing Consent Source') ?? '').toLowerCase();
  // Another platform's own word for it is no reason to refuse the customer.
  const source = SOURCES.find((candidate) => candidate === named) ?? null;
  return { accepted, changedAt, source };
}

/** The customer's row, in `CUSTOMER_COLUMNS` order, each cell escaped. */
export function customerRecord(
  { customer, address }: ExportedCustomer,
  exponent: number,
): string[] {
  return [
    customer.email ?? '',
    customer.firstName,
    customer.lastName,
    customer.phone,
    customer.locale ?? '',
    String(customer.consent.accepted),
    customer.consent.changedAt?.toISOString() ?? '',
    customer.consent.source ?? '',
    customer.tags.join(', '),
    customer.note,
    address?.firstName ?? '',
    address?.lastName ?? '',
    address?.company ?? '',
    address?.address1 ?? '',
    address?.address2 ?? '',
    address?.city ?? '',
    address?.regionCode ?? '',
    address?.postalCode ?? '',
    address?.countryCode ?? '',
    address?.phone ?? '',
    String(customer.ordersCount),
    decimalOf(customer.totalSpentAmount, exponent),
    customer.createdAt.toISOString(),
  ].map(escapeCell);
}
