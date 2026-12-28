// The words for what the audit log records (P7.5.5): an action such as `tax_rate.updated` is an area
// and what was done to it, each with a text of its own. A code without one is shown as it is, so an
// entry of a newer API is never hidden.
import { useMemo } from 'react';
import { useMessages, useTranslations } from 'use-intl';

import type { AuditLogEntry } from '../api.ts';
import { messageKeyOf, optionalMessage } from '../errors.ts';

export interface AuditText {
  readonly area: (area: string) => string;
  readonly action: (action: string) => string;
  readonly actor: (actor: AuditLogEntry['actor']) => string;
  /** The areas to choose from, in the order of their names. */
  readonly areas: readonly { readonly value: string; readonly label: string }[];
}

/** `taxRate` → `tax_rate`: the catalog's key back to the API's code. */
const codeOf = (key: string): string =>
  key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

export function useAuditText(): AuditText {
  const t = useTranslations();
  const locale = useMessages();
  return useMemo(() => {
    const word = (group: 'areas' | 'verbs', code: string) =>
      optionalMessage(t, `admin.audit.${group}.${messageKeyOf(code)}`) ?? code;
    const area = (code: string) => word('areas', code);
    return {
      area,
      action: (action) => {
        const [of = '', ...done] = action.split('.');
        return t('admin.audit.action', { area: area(of), verb: word('verbs', done.join('.')) });
      },
      actor: ({ type, name, email }) => {
        if (type === 'staff' || type === 'system') return t('admin.audit.actors.platform');
        if (type === 'anonymous') return t('admin.audit.actors.anonymous');
        return name ?? email ?? t(`admin.audit.actors.${type === 'app' ? 'goneToken' : 'gone'}`);
      },
      areas: Object.keys(locale.admin.audit.areas)
        .map((key) => ({ value: codeOf(key), label: area(codeOf(key)) }))
        .toSorted((a, b) => a.label.localeCompare(b.label)),
    };
  }, [t, locale]);
}
