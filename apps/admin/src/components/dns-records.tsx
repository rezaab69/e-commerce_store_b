// The DNS records a merchant creates at their domain, each part with a button that copies it: for
// custom domains (P5.7.6) and for a sender address of one's own (P7.8.4).
import { Button, useToast } from '@sb/ui';
import { CopyIcon } from 'lucide-react';
import type { JSX } from 'react';
import { useTranslations } from 'use-intl';

export interface DnsRecord {
  readonly type: string;
  readonly name: string;
  readonly value: string;
}

export function DnsRecordList({
  records,
}: {
  readonly records: readonly DnsRecord[];
}): JSX.Element {
  const t = useTranslations('admin.domains.records');
  return (
    <ul className="flex flex-col gap-2">
      {records.map(({ type, name, value }) => (
        <li key={`${type}-${value}`} className="rounded-md border border-border p-3">
          <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1">
            <dt className="text-fg-muted">{t('type')}</dt>
            <dd className="col-span-2">{type}</dd>
            <dt className="text-fg-muted">{t('name')}</dt>
            <dd dir="ltr" className="font-mono break-all">
              {name}
            </dd>
            <dd>
              <Copy text={name} label={t('copyName', { type })} />
            </dd>
            <dt className="text-fg-muted">{t('value')}</dt>
            <dd dir="ltr" className="font-mono break-all">
              {value}
            </dd>
            <dd>
              <Copy text={value} label={t('copyValue', { type })} />
            </dd>
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Copy({ text, label }: { readonly text: string; readonly label: string }): JSX.Element {
  const t = useTranslations('admin.domains.records');
  const toast = useToast();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => {
            toast({ title: t('copied'), tone: 'success' });
          },
          () => {
            toast({ title: t('notCopied'), tone: 'danger' });
          },
        );
      }}
    >
      <CopyIcon aria-hidden />
    </Button>
  );
}
