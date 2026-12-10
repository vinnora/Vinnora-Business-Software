import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { rawRecords, str } from '@/lib/finance/system';
import { canMarket } from '@/lib/marketing/common';
import { SURVEY_TEMPLATES } from '@/lib/marketing/surveys';
import { surveyFromTemplateAction } from '@/lib/marketing/actions';
import { ActionButton } from '@/components/sales/sales-buttons';
import { Head, Section } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Surveys' };

const COLUMNS = ['Draft', 'Open', 'Closed'];

/** Surveys as a board by status; with none yet, three ready-made surveys to start from. */
export default function SurveysPage(props: PageProps<'/app/[app]/surveys'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Surveys {...props} />
    </Suspense>
  );
}

async function Surveys({ params }: PageProps<'/app/[app]/surveys'>) {
  const { app } = await params;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Survey').read) notFound();
  const appHref = `/app/${app}`;
  const surveys = await rawRecords(cu.org.id, 'Survey', undefined, 1000);
  const responses = await rawRecords(cu.org.id, 'SurveyResponse', undefined, 100000);
  const count = new Map<string, number>();
  for (const r of responses) count.set(str(r.data.survey), (count.get(str(r.data.survey)) ?? 0) + 1);
  const create = canMarket(cu) && objectAccess(cu, 'Survey').create;
  const templates = (
    <div className="grid gap-3 p-4 sm:grid-cols-3">
      {SURVEY_TEMPLATES.map((t, i) => (
        <div key={t.name} className="rounded-lg border border-line p-4">
          <p className="font-medium">{t.name}</p>
          <p className="mt-1 text-xs text-muted">
            {t.questions.length} questions · {t.surveyType}
          </p>
          <p className="mt-2 text-sm text-gray-700">{t.description}</p>
          {create && (
            <div className="mt-3">
              <ActionButton action={surveyFromTemplateAction.bind(null, i)} label="Use this survey" busy="Creating…" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
  return (
    <div className="space-y-5">
      <Head
        title="Surveys"
        text="Feedback, NPS and live audience surveys: build them, share the link, run them live, and see the answers."
        action={
          create ? (
            <Link href={`${appHref}/Survey/new`} className="btn-primary">
              New survey
            </Link>
          ) : undefined
        }
      />
      {surveys.length ? (
        <div className="grid gap-4 md:grid-cols-3">
          {COLUMNS.map((col) => (
            <div key={col} className="rounded-lg bg-gray-50 p-2">
              <h2 className="px-1 pb-2 text-sm font-semibold">
                {col} <span className="text-muted">({surveys.filter((s) => (str(s.data.status) || 'Draft') === col).length})</span>
              </h2>
              <div className="space-y-2">
                {surveys
                  .filter((s) => (str(s.data.status) || 'Draft') === col)
                  .map((s) => (
                    <Link key={s.id} href={`${appHref}/surveys/${s.id}`} className="card block p-3 hover:ring-1 hover:ring-el">
                      <p className="font-medium">{s.name}</p>
                      <p className="text-xs text-muted">
                        {str(s.data.surveyType)} · {count.get(s.id) ?? 0} responses
                        {!['', 'Off', 'Ended'].includes(str(s.data.liveStatus)) && <span className="ml-1 rounded bg-rose-50 px-1 text-rose-700">Live</span>}
                      </p>
                    </Link>
                  ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Section title="No surveys yet: start from one of these">{templates}</Section>
      )}
      {surveys.length > 0 && create && <Section title="Ready-made surveys">{templates}</Section>}
    </div>
  );
}
