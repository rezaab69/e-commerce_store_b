import { createFileRoute } from '@tanstack/react-router';
import type { JSX } from 'react';

import { ArticleLoader } from '../../../../../../../../content/document-pages.tsx';
import { RequirePermission } from '../../../../../../../../shell/require-permission.tsx';
import { useCurrentStore } from '../../../../route.tsx';

/** An article of a blog (CNT-003). */
export const Route = createFileRoute(
  '/_app/stores/$storeId/content/blogs/$blogId/articles/$articleId',
)({ component: OneArticle });

function OneArticle(): JSX.Element {
  const store = useCurrentStore();
  const { api } = Route.useRouteContext();
  const { blogId, articleId } = Route.useParams();
  return (
    <RequirePermission store={store} permission="content:read">
      <ArticleLoader
        key={articleId}
        api={api}
        store={store}
        blogId={blogId}
        articleId={articleId}
      />
    </RequirePermission>
  );
}
