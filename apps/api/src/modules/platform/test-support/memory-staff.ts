// An in-memory `StaffAdminRepository` for the use cases' tests; a failed transaction leaves nothing.
import type { Uuid } from '@sb/core';

import type {
  StaffAccount,
  StaffAdminRepository,
  StaffAdminTransaction,
  StaffMember,
} from '../application/ports.ts';

export interface MemoryStaff extends StaffAdminRepository {
  readonly staff: Map<Uuid, StaffMember>;
  readonly audit: { readonly action: string; readonly userId: Uuid; readonly summary: object }[];
}

export function memoryStaff(accounts: readonly StaffAccount[]): MemoryStaff {
  const staff = new Map<Uuid, StaffMember>();
  const audit: { action: string; userId: Uuid; summary: object }[] = [];
  return {
    staff,
    audit,
    list: () => Promise.resolve([...staff.values()].sort((a, b) => a.email.localeCompare(b.email))),
    async transaction(work) {
      const staged = new Map(staff);
      const entries: typeof audit = [];
      const tx: StaffAdminTransaction = {
        findAccount: (email) =>
          Promise.resolve(
            accounts.find((account) => account.email === email.toLowerCase()) ?? null,
          ),
        find: (userId) => Promise.resolve(staged.get(userId) ?? null),
        save: ({ userId, role, isActive, now }) => {
          const account = accounts.find(({ id }) => id === userId);
          if (account === undefined) throw new Error(`no account ${userId}`);
          staged.set(userId, {
            userId,
            email: account.email,
            name: account.name,
            role,
            isActive,
            updatedAt: now,
          });
          return Promise.resolve();
        },
        audit: ({ action, userId, summary }) => {
          entries.push({ action, userId, summary });
          return Promise.resolve();
        },
      };
      const result = await work(tx);
      staff.clear();
      for (const [key, value] of staged) staff.set(key, value);
      audit.push(...entries);
      return result;
    },
  };
}
