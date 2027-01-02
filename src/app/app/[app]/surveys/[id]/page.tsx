import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, FileDown } from 'lucide-react';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { formatDateTimeIN } from '@/lib/india';
import { QUESTION_TYPES, SURVEY_MAPPINGS } from '@/lib/metadata/marketing-objects';
import { canMarket, originFor } from '@/lib/marketing/common';
import { answerText, parseAnswers, questionsOf, surveyResults, type Question, type QuestionResult } from '@/lib/marketing/surveys';
import { copySurveyAction, deleteSurveyQuestion, liveSurvey, moveSurveyQuestion, reviewResponse, saveSurveyQuestion, setSurveyStatus } from '@/lib/marketing/actions';
import { AutoRefresh, QuestionEditor, type QuestionValues } from '@/components/marketing/controls';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';
import { ConfirmActionButton } from '@/components/marketing/confirm-action-button';
import { Bar, Empty, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Survey' };

const VIEWS = [
  ['build', 'Questions'],
  ['results', 'Results'],
  ['live', 'Live session'],
  ['responses', 'Responses'],
] as const;

export default function SurveyPage(props: PageProps<'/app/[app]/surveys/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Survey {...props} />
    </Suspense>
  );
}

const values = (q?: Question): QuestionValues => ({
  name: q?.title ?? '',
  questionType: q?.type ?? 'Single choice',
  choices: q ? q.choices.map((c) => (c.score === null ? c.label : `${c.label}=${c.score}`)).join('\n') : '',
  required: q?.required ?? false,
  description: q?.help ?? '',
  imageUrl: q?.imageUrl ?? '',
  showIfQuestion: q?.showIf ?? '',
  showIfAnswer: q?.showIfAnswer.join('|') ?? '',
  mapTo: q?.mapTo ?? '',
  isScore: q?.isScore ?? false,
});

async function Survey({ params, searchParams }: PageProps<'/app/[app]/surveys/[id]'>) {
  const { app, id } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Survey').read) notFound();
  const orgId = cu.org.id;
  const s = await rawRecord(orgId, 'Survey', id);
  if (!s) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/surveys/${id}`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'build';
  const edit = canMarket(cu) && objectAccess(cu, 'SurveyQuestion').edit;
  const status = str(s.data.status) || 'Draft';
  const link = `${await originFor(orgId)}/s/${str(s.data.publicToken)}`;
  const qs = await questionsOf(orgId, id);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted">
            <Link href={`${appHref}/surveys`} className="underline">
              Surveys
            </Link>{' '}
            ·{' '}
            <Link href={`${appHref}/Survey/${id}`} className="underline">
              Survey record
            </Link>{' '}
            · {status}
          </p>
          <h1 className="text-2xl font-semibold">{s.name}</h1>
          {str(s.data.publicToken) && (
            <a href={link} target="_blank" rel="noreferrer" className="text-sm text-el">
              {link} <ExternalLink className="inline h-3 w-3" />
            </a>
          )}
        </div>
        {edit && (
          <div className="flex flex-wrap gap-2">
            {status !== 'Open' && <ActionButton primary action={setSurveyStatus.bind(null, id, 'Open')} label="Open for answers" busy="Opening…" />}
            {status === 'Open' && <ActionButton action={setSurveyStatus.bind(null, id, 'Closed')} label="Close" busy="Closing…" />}
            <ActionButton action={copySurveyAction.bind(null, id)} label="Copy" busy="Copying…" />
          </div>
        )}
      </div>
      <Tabs base={base} views={VIEWS} current={view} label="Survey views" />
      {view === 'build' && (
        <Section title={`${qs.length} questions`} hint="Pictures open full size when tapped. “Only show if” shows a question depending on an earlier answer. Use Page break to split the survey into pages.">
          <ol className="divide-y divide-line">
            {qs.map((q, i) => (
              <li key={q.id} className="space-y-2 px-5 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {i + 1}. {q.title}
                      {q.required && <span className="text-red-700"> *</span>}
                    </p>
                    <p className="text-xs text-muted">
                      {q.type}
                      {q.choices.length ? ` · ${q.choices.map((c) => c.label).join(' / ')}` : ''}
                      {q.showIf ? ` · only if “${qs.find((x) => x.id === q.showIf)?.title ?? '?'}” is ${q.showIfAnswer.join(' or ') || 'answered'}` : ''}
                      {q.mapTo ? ` · saves the ${q.mapTo.toLowerCase()}` : ''}
                      {q.isScore ? ' · the score' : ''}
                    </p>
                    {q.imageUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={q.imageUrl} alt="" className="mt-1 max-h-20 rounded border border-line" />
                    )}
                  </div>
                  {edit && (
                    <div className="flex items-center gap-1">
                      <ActionButton action={moveSurveyQuestion.bind(null, q.id, 'up')} label="" busy="" title="Move up" icon={<ArrowUp className="h-3.5 w-3.5" />} />
                      <ActionButton action={moveSurveyQuestion.bind(null, q.id, 'down')} label="" busy="" title="Move down" icon={<ArrowDown className="h-3.5 w-3.5" />} />
                      <ConfirmActionButton action={deleteSurveyQuestion.bind(null, q.id)} label="Delete" busy="Deleting…" confirm="Delete this question and its answers? Any “only show if” rules that depend on it will be cleared too." />
                    </div>
                  )}
                </div>
                {edit && <QuestionEditor surveyId={id} id={q.id} initial={values(q)} types={QUESTION_TYPES} mappings={SURVEY_MAPPINGS} others={qs.filter((x) => x.id !== q.id).map((x) => ({ id: x.id, title: x.title, choices: x.choices.map((c) => c.label) }))} save={saveSurveyQuestion} />}
              </li>
            ))}
          </ol>
          {!qs.length && <Empty text="No questions yet." />}
          {edit && (
            <div className="border-t border-line p-4">
              <p className="mb-2 text-sm font-semibold">Add a question</p>
              <QuestionEditor surveyId={id} id={null} initial={values()} types={QUESTION_TYPES} mappings={SURVEY_MAPPINGS} others={qs.map((x) => ({ id: x.id, title: x.title, choices: x.choices.map((c) => c.label) }))} save={saveSurveyQuestion} />
            </div>
          )}
        </Section>
      )}
      {view === 'results' && <Results canExport={hasSystemPermission(cu, 'exportReports')} orgId={orgId} id={id} appHref={appHref} />}
      {view === 'live' && <Live orgId={orgId} s={s} link={link} edit={edit} />}
      {view === 'responses' && <Responses orgId={orgId} id={id} appHref={appHref} edit={objectAccess(cu, 'SurveyResponse').edit} />}
    </div>
  );
}

function QuestionBars({ q }: { q: QuestionResult }) {
  const max = Math.max(1, ...q.counts.map((c) => c.n));
  return (
    <div className="space-y-1.5 px-5 py-3">
      <p className="text-sm font-medium">{q.title}</p>
      <p className="text-xs text-muted">
        {q.answered} answered{q.average !== null ? ` · average ${q.average}` : ''}
      </p>
      {q.counts.map((c) => (
        <div key={c.label} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-2 text-sm">
          <span className="truncate">{c.label}</span>
          <Bar pct={(c.n / max) * 100} />
          <span className="text-right tabular-nums">{c.n}</span>
        </div>
      ))}
      {q.texts.slice(-8).map((t, i) => (
        <p key={i} className="rounded bg-gray-50 px-2 py-1 text-sm">
          {t}
        </p>
      ))}
    </div>
  );
}

async function Results({ canExport, orgId, id, appHref }: { canExport: boolean; orgId: string; id: string; appHref: string }) {
  const { responses, questions } = await surveyResults(orgId, id);
  const done = responses.filter((r) => str(r.data.status) !== 'In Progress');
  const scores = done.filter((r) => str(r.data.score) !== '').map((r) => Number(r.data.score)).filter(Number.isFinite);
  const promoters = scores.filter((n) => n >= 9).length;
  const detractors = scores.filter((n) => n <= 6).length;
  return (
    <div className="space-y-4">
      <AutoRefresh seconds={10} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="Responses" value={done.length} />
        <Tile label="Average score" value={scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : '—'} />
        <Tile label="NPS" value={scores.length ? Math.round(((promoters - detractors) / scores.length) * 100) : '—'} hint={`${promoters} promoters, ${detractors} detractors`} />
        <Tile label="Need a follow-up" value={done.filter((r) => r.data.needsFollowUp === true).length} />
      </div>
      <Section
        title="Results"
        hint="Updates as answers come in."
        action={
          canExport && (
            <a href={`${appHref}/mailings/export?survey=${id}`} className="btn-secondary">
              <FileDown className="h-4 w-4" /> Spreadsheet
            </a>
          )
        }
      >
        <div className="divide-y divide-line">
          {questions.map((q) => (
            <QuestionBars key={q.id} q={q} />
          ))}
        </div>
        {!questions.length && <Empty text="No questions." />}
      </Section>
    </div>
  );
}

async function Live({ orgId, s, link, edit }: { orgId: string; s: NonNullable<Awaited<ReturnType<typeof rawRecord>>>; link: string; edit: boolean }) {
  const status = str(s.data.liveStatus) || 'Off';
  const qs = (await questionsOf(orgId, s.id)).filter((q) => q.type !== 'Page break');
  const q = qs.find((x) => x.id === str(s.data.liveQuestion));
  const started = str(s.data._liveStarted);
  const res = q ? (await surveyResults(orgId, s.id, { since: started, only: q.id })).questions[0] : null;
  const joined = started ? (await rawRecords(orgId, 'SurveyResponse', undefined, 100000)).filter((r) => r.data.survey === s.id && r.data.fromLiveSession === true && (str(r.data.status) === 'In Progress' || str(r.data.submittedAt) >= started)).length : 0;
  const on = !['Off', 'Ended'].includes(status);
  return (
    <div className="space-y-4">
      {on && <AutoRefresh seconds={3} />}
      <Section title="Live session" hint="Show this page on a screen. People open the link on their phones; you move everyone to the next question, and show the results after each one.">
        <div className="flex flex-wrap items-center gap-6 p-5">
          <div>
            <p className="text-xs text-muted">Join at</p>
            <p className="font-mono text-lg">{link}</p>
            {on && <p className="text-xs text-muted">Session code {str(s.data.liveCode)}</p>}
          </div>
          <div>
            <p className="text-xs text-muted">Status</p>
            <p className="text-lg font-semibold">{status}</p>
          </div>
          <div>
            <p className="text-xs text-muted">Answering</p>
            <p className="text-lg font-semibold tabular-nums">{joined}</p>
          </div>
        </div>
        {edit && (
          <div className="flex flex-wrap gap-2 border-t border-line p-4">
            {!on && <ActionButton primary action={liveSurvey.bind(null, s.id, 'start')} label="Start a session" busy="Starting…" />}
            {on && (status === 'Waiting' || status === 'Results') && <ActionButton primary action={liveSurvey.bind(null, s.id, 'next')} label={q ? 'Next question' : 'First question'} busy="Moving on…" />}
            {on && status === 'Question' && <ActionButton primary action={liveSurvey.bind(null, s.id, 'results')} label="Show results" busy="Loading…" />}
            {on && <ActionButton action={liveSurvey.bind(null, s.id, 'end')} label="End session" busy="Ending…" />}
          </div>
        )}
      </Section>
      {q && (
        <Section title={`Question ${qs.indexOf(q) + 1} of ${qs.length}`}>
          {res ? <QuestionBars q={res} /> : <Empty text="No answers yet." />}
        </Section>
      )}
      {status === 'Ended' && <p className="text-sm text-muted">The session has ended: participants see “{str(s.data.endMessage) || 'Thank you for taking part!'}”. Their answers are in Responses.</p>}
    </div>
  );
}

async function Responses({ orgId, id, appHref, edit }: { orgId: string; id: string; appHref: string; edit: boolean }) {
  const qs = await questionsOf(orgId, id);
  const rs = (await rawRecords(orgId, 'SurveyResponse', undefined, 100000)).filter((r) => r.data.survey === id).sort((a, b) => str(b.data.submittedAt).localeCompare(str(a.data.submittedAt))).slice(0, 300);
  return (
    <Section title="Responses" hint="Review each person’s answers, add notes for the team, and reply to them by email.">
      {rs.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Who</th>
              <th className={THR}>Score</th>
              <th className={TH}>Answers</th>
              <th className={TH}>Notes</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {rs.map((r) => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className={TD}>
                  <Link href={`${appHref}/SurveyResponse/${r.id}`} className="text-el hover:underline">
                    {str(r.data.respondentName) || str(r.data.email) || r.name}
                  </Link>
                  <span className="block text-xs text-muted">
                    {formatDateTimeIN(r.data.submittedAt)}
                    {str(r.data.status) === 'In Progress' ? ' · in progress' : ''}
                    {r.data.needsFollowUp === true ? ' · needs follow-up' : ''}
                  </span>
                  {isId(r.data.contact) && (
                    <Link href={`${appHref}/Contact/${str(r.data.contact)}`} className="text-xs underline">
                      Contact
                    </Link>
                  )}
                  {isId(r.data.enquiry) && (
                    <Link href={`${appHref}/Enquiry/${str(r.data.enquiry)}`} className="ml-2 text-xs underline">
                      Enquiry
                    </Link>
                  )}
                </td>
                <td className={TDR}>{str(r.data.score)}</td>
                <td className={`${TD} max-w-md whitespace-pre-line text-xs`}>{answerText(qs, parseAnswers(r.data.answerData)) || str(r.data.answers)}</td>
                <td className={`${TD} max-w-xs whitespace-pre-line text-xs text-muted`}>{str(r.data.reviewNotes)}</td>
                <td className={TD}>
                  {edit && (
                    <div className="flex flex-col gap-1">
                      <MiniForm action={reviewResponse.bind(null, r.id) as never} label="Note" submit="Add note" busy="Saving…" fields={[{ name: 'notes', label: 'Note for the team', type: 'textarea', required: true }]} />
                      {str(r.data.email) && <MiniForm action={reviewResponse.bind(null, r.id) as never} label="Reply" submit="Send" busy="Sending…" fields={[{ name: 'reply', label: `Email to ${str(r.data.email)}`, type: 'textarea', required: true }]} />}
                      {r.data.needsFollowUp === true && <ActionButton action={reviewResponse.bind(null, r.id, { done: true })} label="Done" busy="Saving…" />}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="No responses yet." />
      )}
    </Section>
  );
}
