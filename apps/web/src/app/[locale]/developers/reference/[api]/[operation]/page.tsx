import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { InlineText } from '../../../../../../components/article-text.tsx';
import { CodeBlock } from '../../../../../../components/code-block.tsx';
import { DeveloperPath } from '../../../../../../components/developer-path.tsx';
import { Fields } from '../../../../../../components/fields.tsx';
import { isApiName, referenceOf, type Shape } from '../../../../../../developers/reference.ts';
import { localPath } from '../../../../../../locales.ts';
import { metadataOf, type Page, pageOf, type PageProps } from '../../../../../../request.ts';

type OperationProps = PageProps<{ readonly api: string; readonly operation: string }>;

async function operationOf({ params }: OperationProps) {
  const page = await pageOf(params);
  const { api, operation: id } = await params;
  if (!isApiName(api)) notFound();
  const operation = referenceOf(api).operations.get(id);
  if (operation === undefined) notFound();
  return { api, operation, page };
}

export async function generateMetadata(props: OperationProps): Promise<Metadata> {
  const { api, operation, page } = await operationOf(props);
  return metadataOf(page, `/developers/reference/${api}/${operation.id}`, {
    title: operation.summary,
    description: operation.description ?? operation.summary,
  });
}

export default async function OperationPage(props: OperationProps): Promise<JSX.Element> {
  const { api, operation, page } = await operationOf(props);
  const { locale, t } = page;
  const { answer, body, deprecated, parameters, permission, problems } = operation;
  return (
    <div className="wrap page article">
      <DeveloperPath page={page}>
        <li>
          <a href={localPath(locale, `/developers/reference/${api}`)}>
            {t(`developers.apis.${api}`)}
          </a>
        </li>
      </DeveloperPath>
      <article>
        <h1 lang="en" dir="ltr">
          {operation.summary}
        </h1>
        <CodeBlock text={`${operation.method} ${operation.path}`} />
        {deprecated === null ? null : (
          <p>
            <strong>{t('developers.deprecated', { day: deprecated.sunset })}</strong>{' '}
            {deprecated.replacedBy === null
              ? null
              : t('developers.replacedBy', { operation: deprecated.replacedBy })}
          </p>
        )}
        {operation.description === null ? null : (
          <p lang="en" dir="ltr">
            <InlineText text={operation.description} />
          </p>
        )}
        <p>
          <code dir="ltr">{operation.id}</code>
          {permission === null ? null : (
            <>
              {' · '}
              {t('developers.permission')}: <code dir="ltr">{permission}</code>
            </>
          )}
        </p>
        {parameters.length === 0 ? null : (
          <>
            <h2>{t('developers.parameters')}</h2>
            <Fields
              required={t('developers.required')}
              fields={parameters.map((parameter) => ({
                ...parameter,
                type: `${parameter.type} (${parameter.place})`,
              }))}
            />
          </>
        )}
        {body === null ? null : (
          <>
            <h2>{t('developers.body')}</h2>
            <ShapeText shape={body} page={page} />
          </>
        )}
        <h2>{t('developers.answer', { status: answer.status })}</h2>
        {answer.shape === null ? (
          <p>{t('developers.noBody')}</p>
        ) : (
          <ShapeText shape={answer.shape} page={page} />
        )}
        <h2>{t('developers.problems')}</h2>
        <p>
          <span dir="ltr">{problems.join(', ')}</span> {'· '}
          <a href={localPath(locale, '/developers/errors')}>{t('developers.errors')}</a>
        </p>
      </article>
    </div>
  );
}

function ShapeText({
  shape: { fields, type },
  page: { t },
}: {
  readonly shape: Shape;
  readonly page: Page;
}): JSX.Element {
  return fields.length === 0 ? (
    <p>
      <code dir="ltr">{type}</code>
    </p>
  ) : (
    <Fields fields={fields} required={t('developers.required')} />
  );
}
