// An in-memory `FlagRepository` for the use cases' tests; a failed transaction leaves nothing.
import type { Uuid } from '@sb/core';

import { operatorNote } from '../../../runtime/audit/operator.ts';
import type { FlagRepository, FlagTransaction, StoredFlag } from '../application/ports.ts';

export interface MemoryFlags extends FlagRepository {
  readonly flags: Map<string, StoredFlag>;
  readonly audit: { readonly action: string; readonly summary: object }[];
}

export function memoryFlags(): MemoryFlags {
  const flags = new Map<string, StoredFlag>();
  const audit: { action: string; summary: object }[] = [];
  let next = 0;
  return {
    flags,
    audit,
    list: () => Promise.resolve([...flags.values()].sort((a, b) => a.key.localeCompare(b.key))),
    async transaction(work) {
      const staged = new Map(flags);
      const entries: typeof audit = [];
      const tx: FlagTransaction = {
        find: (key) => Promise.resolve(staged.get(key) ?? null),
        upsert: (flag) => {
          next += 1;
          const id = (staged.get(flag.key)?.id ??
            `0193c0a0-0000-7000-8000-${String(next).padStart(12, '0')}`) as Uuid;
          staged.set(flag.key, {
            id,
            key: flag.key,
            description: flag.description,
            enabled: flag.enabled,
            rules: flag.rules,
            updatedAt: flag.now,
          });
          return Promise.resolve(id);
        },
        remove: (key) => {
          const id = staged.get(key)?.id ?? null;
          staged.delete(key);
          return Promise.resolve(id);
        },
        audit: (entry) => {
          entries.push({
            action: entry.action,
            summary: { ...entry.summary, ...operatorNote(entry.operator) },
          });
          return Promise.resolve();
        },
      };
      const result = await work(tx);
      flags.clear();
      for (const [key, flag] of staged) flags.set(key, flag);
      audit.push(...entries);
      return result;
    },
  };
}
