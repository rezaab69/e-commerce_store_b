import { METAFIELD_DEFINITIONS_MAX, METAFIELD_OWNERS } from '@sb/contracts';
import { Badge, Button, LoadingState, Page, Skeleton, useToast } from '@sb/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { type JSX, useState } from 'react';
import { useTranslations } from 'use-intl';

import { type MetafieldDefinition, metafieldDefinitionsQuery } from '../../../../../api.ts';
import { Section } from '../../../../../catalog/section.tsx';
import { messageKeyOf, useDescribeFailure } from '../../../../../errors.ts';
import { DefinitionDialog } from '../../../../../metafields/definition-dialog.tsx';
import type { OwnerType } from '../../../../../metafields/metafield-form.ts';
import {
  DeleteDialog,
  type Deletion,
  LoadFailed,
  SettingsHeader,
} from '../../../../../settings/settings-page.tsx';
import { can } from '../../../../../shell/navigation.ts';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../route.tsx';

/** Settings → Custom data (CAT-010; P6.8.1): the fields a store adds to its records. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/custom-data')({
  component: CustomDataPage,
});

function CustomDataPage(): JSX.Element {
  const t = useTranslations('admin.metafields');
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const toast = useToast();
  const describeFailure = useDescribeFailure();
  const query = metafieldDefinitionsQuery(api, store.id);
  const definitions = useQuery(query);
  const editable = can(store, 'settings:write');
  const [editing, setEditing] = useState<{
    readonly ownerType: OwnerType;
    readonly definition: MetafieldDefinition | null;
  } | null>(null);
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  // The definitions, and the values on the pages of the records.
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['stores', store.id, 'metafields'] });
  const remove = useMutation({
    mutationFn: (asked: Deletion) => asked.run(),
    meta: { failures: 'local' },
    onSuccess: async () => {
      setDeletion(null);
      await refresh();
      toast({ title: t('deleted'), tone: 'success' });
    },
    onError: (error) => {
      setDeletion(null);
      toast({ title: t('deleteFailed'), description: describeFailure(error), tone: 'danger' });
    },
  });
  return (
    <RequirePermission store={store} permission="settings:read">
      <Page width="form">
        <SettingsHeader
          storeId={store.id}
          title={t('pageTitle')}
          description={t('pageDescription')}
        />
        {definitions.isPending ? (
          <LoadingState label={t('loading')}>
            <Skeleton className="h-64 w-full" />
          </LoadingState>
        ) : definitions.isError ? (
          <LoadFailed
            title={t('loadFailed')}
            retryLabel={t('retry')}
            error={definitions.error}
            retry={() => void definitions.refetch()}
          />
        ) : (
          METAFIELD_OWNERS.map((ownerType) => {
            const own = definitions.data.data.filter((one) => one.ownerType === ownerType);
            return (
              <Section
                key={ownerType}
                title={t(`owners.${ownerType}`)}
                actions={
                  editable && own.length < METAFIELD_DEFINITIONS_MAX ? (
                    <Button
                      variant="secondary"
                      aria-label={t('addTo', { owner: t(`owners.${ownerType}`) })}
                      onClick={() => {
                        setEditing({ ownerType, definition: null });
                      }}
                    >
                      {t('add')}
                    </Button>
                  ) : null
                }
              >
                {own.length === 0 ? (
                  <p className="text-sm text-fg-muted">{t('none')}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-border">
                    {own.map((definition) => (
                      <Definition
                        key={definition.id}
                        definition={definition}
                        editable={editable}
                        onEdit={() => {
                          setEditing({ ownerType, definition });
                        }}
                        onDelete={() => {
                          setDeletion({
                            title: t('deleteTitle', { name: definition.name }),
                            description: t('deleteDescription'),
                            run: () =>
                              api.deleteMetafieldDefinition({
                                params: {
                                  storeId: store.id,
                                  metafieldDefinitionId: definition.id,
                                },
                              }),
                          });
                        }}
                      />
                    ))}
                  </ul>
                )}
              </Section>
            );
          })
        )}
      </Page>
      {editing === null ? null : (
        <DefinitionDialog
          api={api}
          storeId={store.id}
          ownerType={editing.ownerType}
          definition={editing.definition}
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
        onConfirm={() => {
          if (deletion !== null) remove.mutate(deletion);
        }}
        onClose={() => {
          setDeletion(null);
        }}
      />
    </RequirePermission>
  );
}

function Definition({
  definition: { key, name, type, description, isVisible },
  editable,
  onEdit,
  onDelete,
}: {
  readonly definition: MetafieldDefinition;
  readonly editable: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}): JSX.Element {
  const t = useTranslations('admin.metafields');
  return (
    <li className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span className="font-medium break-words">
          {name}
          {isVisible ? <Badge className="ms-2">{t('shown')}</Badge> : null}
        </span>
        <span className="text-fg-muted">
          {t(`types.${messageKeyOf(type)}`)} · <bdi className="font-mono text-xs">{key}</bdi>
        </span>
        {description === '' ? null : (
          <span className="break-words text-fg-muted">{description}</span>
        )}
      </div>
      {editable ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" aria-label={t('editNamed', { name })} onClick={onEdit}>
            {t('edit')}
          </Button>
          <Button
            variant="danger-outline"
            aria-label={t('deleteNamed', { name })}
            onClick={onDelete}
          >
            {t('delete')}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
