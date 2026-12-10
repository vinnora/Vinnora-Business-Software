import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { Suspense } from 'react';
import { SurveyForm } from '@/components/marketing/survey-form';
import { adminContext, str } from '@/lib/finance/system';
import { questionsOf, surveyByToken, surveyOpen } from '@/lib/marketing/surveys';

export const metadata: Metadata = { title: 'Survey', robots: { index: false, follow: false } };

/** A survey anyone with the link can answer, or join live when the host is running a session. */
export default function SurveyPage(props: PageProps<'/s/[token]'>) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-slate-50" />}>
      <Survey {...props} />
    </Suspense>
  );
}

async function Survey({ params }: PageProps<'/s/[token]'>) {
  await connection();
  const { token } = await params;
  const hit = await surveyByToken(token);
  if (!hit) notFound();
  const { s, orgId } = hit;
  const org = (await adminContext(orgId))?.org.name ?? '';
  const live = !['', 'Off', 'Ended'].includes(str(s.data.liveStatus));
  const qs = await questionsOf(orgId, s.id);
  const bg = /^https:\/\//.test(str(s.data.backgroundUrl)) ? str(s.data.backgroundUrl) : '';
  return (
    <main className="min-h-screen bg-slate-50 bg-cover bg-fixed bg-center px-4 py-10" style={bg ? { backgroundImage: `url("${bg.replace(/"/g, '%22')}")` } : undefined}>
      <div className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white/95 p-6 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{org}</p>
        <h1 className="mt-1 text-xl font-semibold text-slate-900">{s.name}</h1>
        {str(s.data.description) && <p className="mt-2 whitespace-pre-line text-sm text-slate-600">{str(s.data.description)}</p>}
        <div className="mt-6">
          <SurveyForm
            token={token}
            live={live}
            open={surveyOpen(s)}
            onePerPage={s.data.onePerPage === true}
            endMessage={str(s.data.endMessage)}
            questions={qs.map((q) => ({ id: q.id, title: q.title, type: q.type, choices: q.choices.map((c) => c.label), required: q.required, help: q.help, imageUrl: /^https:\/\//.test(q.imageUrl) ? q.imageUrl : '', showIf: q.showIf, showIfAnswer: q.showIfAnswer }))}
          />
        </div>
      </div>
    </main>
  );
}
