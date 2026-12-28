import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { DeveloperPath } from '../../../../../components/developer-path.tsx';
import { byTag, isApiName, referenceOf } from '../../../../../developers/reference.ts';
import { localPath } from '../../../../../locales.ts';
import { metadataOf, pageOf, type PageProps } from '../../../../../request.ts';

type ReferenceProps = PageProps<{ readonly api: string }>;

async function apiOf({ params }: ReferenceProps) {
  const page = await pageOf(params);
  const { api } = await params;
  if (!isApiName(api)) notFound();
  return { api, page };
}

export async function generateMetadata(props: ReferenceProps): Promise<Metadata> {
  const { api, page } = await apiOf(props);
  return metadataOf(page, `/developers/reference/${api}`, {
    title: page.t(`developers.apis.${api}`),
    description: page.t(`developers.apiLeads.${api}`),
  });
}

export default async function ReferencePage(props: ReferenceProps): Promise<JSX.Element> {
  const { api, page } = await apiOf(props);
  const { locale, t } = page;
  return (
    <div className="wrap page">
      <DeveloperPath page={page}>
        <li>{t('developers.reference')}</li>
      </DeveloperPath>
      <h1>{t(`developers.apis.${api}`)}</h1>
      <p className="lead">{t(`developers.apiLeads.${api}`)}</p>
      <p>
        <a href={`/developers-openapi/${api}`}>{t('developers.openapi')}</a>
      </p>
      {[...byTag(referenceOf(api))].map(([tag, operations]) => (
        <section key={tag} aria-labelledby={`tag-${tag}`}>
          <h2 id={`tag-${tag}`} lang="en">
            {tag}
          </h2>
          <ul className="operations" lang="en" dir="ltr">
            {operations.map(({ id, method, path, summary }) => (
              <li key={id}>
                <a href={localPath(locale, `/developers/reference/${api}/${id}`)}>{summary}</a>
                <code>
                  {method} {path}
                </code>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
