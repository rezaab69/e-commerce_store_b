import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { ArticleLoader } from '../../../../../../../../content/document-pages.tsx';
import { RequirePermission } from '../../../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../../../route.tsx';

/** A new article of a blog (CNT-003). */
export const Route = createFileRoute('/_app/stores/$storeId/content/blogs/$blogId/articles/new')({
  component: NewArticle,
});

function NewArticle(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { blogId } = Route.useParams();
  return (
    <RequirePermission store={store} permission="content:write">
      <ArticleLoader api={api} store={store} blogId={blogId} articleId={null} />
    </RequirePermission>
  );
}
