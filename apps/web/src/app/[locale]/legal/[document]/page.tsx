import { LEGAL_VERSIONS } from '@sb/contracts';
import { legalTexts, legalTextsAreDrafts } from '@sb/i18n/legal';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { formattersFor } from '../../../../i18n.ts';
import { legalDocumentOf, legalSlug } from '../../../../paths.ts';
import { metadataOf, pageOf, type PageProps } from '../../../../request.ts';

type DocumentProps = PageProps<{ readonly document: string }>;

async function documentOf({ params }: DocumentProps) {
  const page = await pageOf(params);
  const document = legalDocumentOf((await params).document);
  if (document === undefined) notFound();
  return { document, page, text: legalTexts(page.locale)[document] };
}

export async function generateMetadata(props: DocumentProps): Promise<Metadata> {
  const { document, page, text } = await documentOf(props);
  return metadataOf(page, `/legal/${legalSlug(document)}`, {
    title: text.title,
    description: text.intro,
  });
}

export default async function DocumentPage(props: DocumentProps): Promise<JSX.Element> {
  const { document, page, text } = await documentOf(props);
  const { locale, t } = page;
  const version = LEGAL_VERSIONS[document];
  return (
    <article className="wrap page article">
      <h1>{text.title}</h1>
      <p className="note">
        {t('legal.version', { date: formattersFor(locale).date(new Date(version), 'long') })}
      </p>
      {legalTextsAreDrafts() ? <p className="card">{t('legal.draft')}</p> : null}
      <p className="lead">{text.intro}</p>
      {text.sections.map(({ heading, paragraphs }) => (
        <section key={heading}>
          <h2>{heading}</h2>
          {paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
    </article>
  );
}
