// Between the console's records and the shapes of its contracts.
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { decodeCursor } from '../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../runtime/http/problem-filter.ts';
import type { OrganizationRow, Person, StoreRow, UserRow } from './console-directory.ts';

const POSITION = z.tuple([z.coerce.date(), z.uuid()]);

type Entity = keyof typeof ID_PREFIXES;

/** The UUID of an identifier the contract checked; one that no row can have is not found. */
export function uuidOf(entity: Entity, id: string, what: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(what));
  return decoded.value;
}

export const optionalUuidOf = (entity: Entity, id: string | undefined): Uuid | null =>
  id === undefined ? null : uuidOf(entity, id, 'Resource');

/** The position of a list sorted by a moment and the identifier. */
export function positionOf(
  cursor: string | undefined,
  sort: string,
): { readonly at: Date; readonly id: Uuid } | null {
  const position = orProblem(decodeCursor(cursor, sort, POSITION));
  // Verified boundary: the cursor's schema checked that the identifier is a UUID.
  return position === null ? null : { at: position[0], id: position[1] as Uuid };
}

/** Who made what is under review; one without a profile any more has its organization's name. */
export const partnerOf = ({
  contactEmail,
  organizationName,
  partnerName,
  websiteUrl,
}: {
  readonly contactEmail: string | null;
  readonly organizationName: string;
  readonly partnerName: string | null;
  readonly websiteUrl: string | null;
}): {
  readonly name: string;
  readonly contactEmail: string | null;
  readonly websiteUrl: string | null;
} => ({ name: partnerName ?? organizationName, contactEmail, websiteUrl });

export const moment = (at: Date | null): string | null => at?.toISOString() ?? null;

/** A record as the contracts have it: its identifier with a prefix, its moments as text. */
type Wire<T> = {
  readonly [K in keyof T]: K extends 'id' | 'userId' ? string : T[K] extends Date ? string : T[K];
};

export const personBody = ({ email, name, role, userId }: Person): Wire<Person> => ({
  userId: encodeTypeId(ID_PREFIXES.user, userId),
  email,
  name,
  role,
});

export const organizationRow = ({
  createdAt,
  id,
  ...row
}: OrganizationRow): Wire<OrganizationRow> => ({
  ...row,
  id: encodeTypeId(ID_PREFIXES.organization, id),
  createdAt: createdAt.toISOString(),
});

export const storeRow = ({ createdAt, id, ...row }: StoreRow): Wire<StoreRow> => ({
  ...row,
  id: encodeTypeId(ID_PREFIXES.store, id),
  createdAt: createdAt.toISOString(),
});

export const userRow = ({
  createdAt,
  id,
  lastSignInAt,
  ...row
}: UserRow): Omit<Wire<UserRow>, 'lastSignInAt'> & { readonly lastSignInAt: string | null } => ({
  ...row,
  id: encodeTypeId(ID_PREFIXES.user, id),
  createdAt: createdAt.toISOString(),
  lastSignInAt: moment(lastSignInAt),
});
