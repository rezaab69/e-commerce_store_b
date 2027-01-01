import { PAYMENT_GATEWAY_CURRENCIES, PAYMENT_MODES, PAYMENT_PROVIDERS } from '@sb/contracts';
import {
  Badge,
  Banner,
  Button,
  LoadingState,
  Skeleton,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@sb/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useLocale, useTranslations } from 'use-intl';

import { paymentMethodsQuery, paymentModeQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { useDescribeFailure } from '../../../../../errors.ts';
import { PaymentMethodDialog } from '../../../../../payments/payment-method-dialog.tsx';
import {
  isGateway,
  type PaymentMethod,
  type PaymentMode,
  PROVIDER_KEY,
  type ProviderName,
} from '../../../../../payments/payment-method-form.ts';
import {
  DeleteDialog,
  type Deletion,
  LoadFailed,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useStoreDetails } from '../../../../../stores/use-store-formatters.ts';
import { useCurrentStore } from '../route.tsx';

/** Settings → Payments (PAY-001, PAY-003, PAY-006, PAY-007; P4.6.7). */
export const Route = createFileRoute('/_app/stores/$storeId/settings/payments')({
  component: PaymentsPage,
});

function PaymentsPage(): JSX.Element {
  const store = useCurrentStore();
  return (
    <RequirePermission store={store} permission="payments:manage">
      <Payments />
    </RequirePermission>
  );
}

function Payments(): JSX.Element {
  const t = useTranslations('admin.settings.payments');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const methods = useQuery(paymentMethodsQuery(api, store.id));
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6">
      <SettingsHeader storeId={store.id} title={t('title')} description={t('description')} />
      {methods.isPending ? (
        <LoadingState label={t('loading')}>
          <Skeleton className="h-32 w-full" />
        </LoadingState>
      ) : methods.isError ? (
        <LoadFailed
          title={t('loadFailed')}
          retryLabel={t('retry')}
          error={methods.error}
          retry={() => void methods.refetch()}
        />
      ) : (
        <Methods methods={methods.data} />
      )}
    </div>
  );
}

/** The dialog's subject: an existing method, or a new one of a provider. */
interface Editing {
  readonly provider: ProviderName;
  readonly method: PaymentMethod | null;
}

function Methods({ methods }: { readonly methods: readonly PaymentMethod[] }): JSX.Element {
  const t = useTranslations('admin.settings.payments');
  const store = useCurrentStore();
  const { api, queryClient } = Route.useRouteContext();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: paymentMethodsQuery(api, store.id).queryKey }),
      // The shell shows whether the store takes real money.
      queryClient.invalidateQueries({ queryKey: paymentModeQuery(api, store.id).queryKey }),
    ]);
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: PaymentMethod) =>
      api.updatePaymentProvider({
        params: { storeId: store.id, paymentProviderId: id },
        body: { enabled: !enabled },
      }),
    meta: { failures: 'local' },
    onSuccess: async ({ enabled, displayName }) => {
      await refresh();
      toast({
        title: t(enabled ? 'turnedOn' : 'turnedOff', { name: displayName }),
        tone: 'success',
      });
    },
    onError: (error) => {
      toast({ title: t('saveFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  const remove = useMutation({
    mutationFn: ({ run }: Deletion) => run(),
    meta: { failures: 'local' },
    onSuccess: async () => {
      await refresh();
      toast({ title: t('deleted'), tone: 'success' });
    },
    onError: (error) => {
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
    onSettled: () => {
      setDeletion(null);
    },
  });
  const freeModesOf = (provider: ProviderName): readonly PaymentMode[] =>
    PAYMENT_MODES.filter(
      (mode) => !methods.some((method) => method.provider === provider && method.mode === mode),
    );
  const testing = methods.some(({ enabled, mode }) => enabled && mode === 'test');
  return (
    <>
      {testing ? (
        <Banner tone="warning" title={t('testMode')} description={t('testModeDescription')} />
      ) : null}
      <Section title={t('methods')} description={t('methodsDescription')}>
        {methods.length === 0 ? (
          <p className="text-sm">{t('noMethods')}</p>
        ) : (
          <Table>
            <TableCaption className="sr-only">{t('methods')}</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col">{t('columns.name')}</TableHead>
                <TableHead scope="col">{t('columns.provider')}</TableHead>
                <TableHead scope="col">{t('columns.status')}</TableHead>
                <TableHead scope="col">
                  <span className="sr-only">{t('columns.actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {methods.map((method) => {
                const gateway = isGateway(method.provider);
                // Two accounts of a gateway often share their name: the mode tells them apart.
                const named = {
                  name: gateway
                    ? t('nameInMode', {
                        name: method.displayName,
                        mode: t(`modes.${method.mode}`),
                      })
                    : method.displayName,
                };
                return (
                  <TableRow key={method.id}>
                    <TableCell className="font-medium">{method.displayName}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap items-center gap-2">
                        {t(`providers.${PROVIDER_KEY[method.provider]}`)}
                        {gateway ? (
                          <Badge tone={method.mode === 'test' ? 'warning' : 'neutral'}>
                            {t(`modes.${method.mode}`)}
                          </Badge>
                        ) : null}
                      </span>
                      {method.credentialsHint === null ? null : (
                        <span className="block text-sm text-fg-muted">
                          {t('merchantIdEnds', { hint: method.credentialsHint })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge tone={method.enabled ? 'success' : 'neutral'}>
                        {t(method.enabled ? 'on' : 'off')}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="secondary"
                          disabled={toggle.isPending}
                          aria-label={t(method.enabled ? 'turnOffNamed' : 'turnOnNamed', named)}
                          onClick={() => {
                            toggle.mutate(method);
                          }}
                        >
                          {t(method.enabled ? 'turnOff' : 'turnOn')}
                        </Button>
                        <Button
                          variant="secondary"
                          aria-label={t('editNamed', named)}
                          onClick={() => {
                            setEditing({ provider: method.provider, method });
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          variant="secondary"
                          aria-label={t('deleteNamed', named)}
                          onClick={() => {
                            setDeletion({
                              title: t('deleteTitle', named),
                              description: t('deleteDescription'),
                              run: () =>
                                api.deletePaymentProvider({
                                  params: { storeId: store.id, paymentProviderId: method.id },
                                }),
                            });
                          }}
                        >
                          {t('delete')}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Section>
      <AddMethods
        freeModesOf={freeModesOf}
        onAdd={(provider) => {
          setEditing({ provider, method: null });
        }}
      />
      {editing === null ? null : (
        <PaymentMethodDialog
          api={api}
          storeId={store.id}
          provider={editing.provider}
          method={editing.method}
          freeModes={freeModesOf(editing.provider)}
          onSaved={refresh}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <DeleteDialog
        deletion={deletion}
        pending={remove.isPending}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        onConfirm={(confirmed) => {
          remove.mutate(confirmed);
        }}
        onClose={() => {
          setDeletion(null);
        }}
      />
    </>
  );
}

/** The methods the store can still add. A gateway of another currency says so instead. */
function AddMethods({
  freeModesOf,
  onAdd,
}: {
  readonly freeModesOf: (provider: ProviderName) => readonly PaymentMode[];
  readonly onAdd: (provider: ProviderName) => void;
}): JSX.Element | null {
  const t = useTranslations('admin.settings.payments');
  const locale = useLocale();
  const currency = useStoreDetails().data?.currencyCode;
  // A manual method is there once, whatever its mode.
  const addable = PAYMENT_PROVIDERS.filter((provider) =>
    isGateway(provider)
      ? freeModesOf(provider).length > 0
      : freeModesOf(provider).length === PAYMENT_MODES.length,
  );
  if (addable.length === 0 || currency === undefined) return null;
  const nameOf = (code: string) =>
    new Intl.DisplayNames([locale], { type: 'currency' }).of(code) ?? code;
  return (
    <Section title={t('add')} description={t('addDescription')}>
      <ul className="flex flex-col gap-4">
        {addable.map((provider) => {
          const currencies = isGateway(provider) ? PAYMENT_GATEWAY_CURRENCIES[provider] : [];
          const usable = currencies.length === 0 || currencies.includes(currency);
          return (
            <li key={provider} className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{t(`providers.${PROVIDER_KEY[provider]}`)}</p>
                <p className="text-sm text-fg-muted">
                  {usable
                    ? t(`about.${PROVIDER_KEY[provider]}`)
                    : t('otherCurrency', {
                        takes: new Intl.ListFormat(locale).format(currencies.map(nameOf)),
                        store: nameOf(currency),
                      })}
                </p>
              </div>
              {usable ? (
                <Button
                  variant="secondary"
                  aria-label={t(isGateway(provider) ? 'connectNamed' : 'addNamed', {
                    name: t(`providers.${PROVIDER_KEY[provider]}`),
                  })}
                  onClick={() => {
                    onAdd(provider);
                  }}
                >
                  {t(isGateway(provider) ? 'connect' : 'addOne')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
