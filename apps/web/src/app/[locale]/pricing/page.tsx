import type { Metadata } from 'next';
import type { JSX } from 'react';

import { PlanCard } from '../../../components/plan-card.tsx';
import { formattersFor } from '../../../i18n.ts';
import { metadataOf, pageOf, type PageProps, plansOnOffer } from '../../../request.ts';

const QUESTIONS = ['change', 'pay', 'late', 'leave'] as const;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = await pageOf(params);
  return metadataOf(page, '/pricing', {
    title: page.t('pricing.metaTitle'),
    description: page.t('pricing.metaDescription'),
  });
}

export default async function PricingPage({ params }: PageProps): Promise<JSX.Element> {
  const { env, locale, t } = await pageOf(params);
  const offer = await plansOnOffer();
  const signUp = new URL('/sign-up', env.ADMIN_URL).href;
  return (
    <div className="wrap page">
      <h1>{t('pricing.title')}</h1>
      <p className="lead">{t('pricing.lead')}</p>
      {offer === null || offer.plans.length === 0 ? (
        <p className="card">{t('pricing.away')}</p>
      ) : (
        <>
          <p>{t('pricing.trial', { days: offer.trialDays, plan: offer.trialPlan })}</p>
          <ul className="cards three">
            {offer.plans.map((plan) => (
              <PlanCard
                key={plan.code}
                plan={plan}
                t={t}
                format={formattersFor(locale)}
                signUp={signUp}
              />
            ))}
          </ul>
          <p className="note">{t('pricing.tax')}</p>
        </>
      )}
      <section>
        <h2>{t('pricing.questionsTitle')}</h2>
        {QUESTIONS.map((question) => (
          <details key={question}>
            <summary>{t(`pricing.questions.${question}.question`)}</summary>
            <p>{t(`pricing.questions.${question}.answer`)}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
