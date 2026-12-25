import { NOTIFICATION_TYPES } from '@sb/contracts';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import type { JSX } from 'react';
import { z } from 'zod';

import { NotFound } from '../../../../../../components/route-states.tsx';
import { EmailEditor } from '../../../../../../notifications/email-editor.tsx';
import { RequirePermission } from '../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../route.tsx';

/** The words of one email in one language (NTF-002, P6.6.1); the language is in the address. */
export const Route = createFileRoute('/_app/stores/$storeId/settings/notifications/$type')({
  validateSearch: z.object({ language: z.string().max(35).optional().catch(undefined) }),
  component: EmailPage,
});

function EmailPage(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const params = Route.useParams();
  const { language } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const type = NOTIFICATION_TYPES.find((known) => known === params.type);
  if (type === undefined) return <NotFound />;
  return (
    <RequirePermission store={store} permission="settings:read">
      <EmailEditor
        key={type}
        api={api}
        store={store}
        type={type}
        language={language}
        onLanguage={(chosen) => void navigate({ search: { language: chosen } })}
      />
    </RequirePermission>
  );
}
