import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, notFound } from '@tanstack/react-router';
import type { JSX } from 'react';

import { meQuery } from '../../../../../api.ts';
import { ThemeEditor } from '../../../../../editor/theme-editor.tsx';
import { EditorTexts } from '../../../../../i18n/editor-texts.tsx';
import { NeedsMfa } from '../../../../../stores/needs-mfa.tsx';
import { RequirePermission } from '../../../../../shell/require-permission.tsx';

/**
 * The visual editor (UX §6.2; P5.1.1), over the whole window: `$storeId_` keeps it out of the
 * store's route, which would put it in the shell.
 */
export const Route = createFileRoute('/_app/stores/$storeId_/editor/$themeId')({
  beforeLoad: async ({ context: { queryClient, api }, params }) => {
    const me = await queryClient.query({ ...meQuery(api), staleTime: 'static' });
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's not-found
    if (!me.stores.some(({ id }) => id === params.storeId)) throw notFound();
  },
  component: EditorRoute,
});

function EditorRoute(): JSX.Element {
  const { api, ids } = Route.useRouteContext();
  const { storeId, themeId } = Route.useParams();
  const { data: me } = useSuspenseQuery(meQuery(api));
  const store = me.stores.find(({ id }) => id === storeId);
  // The route's guard has checked it; it can vanish only when `GET /me` changes, as on removal.
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router's not-found
  if (store === undefined) throw notFound();
  if (store.needsMfa) return <NeedsMfa store={store} />;
  return (
    <RequirePermission store={store} permission="themes:read">
      <EditorTexts>
        <ThemeEditor key={themeId} api={api} store={store} themeId={themeId} ids={ids} />
      </EditorTexts>
    </RequirePermission>
  );
}
