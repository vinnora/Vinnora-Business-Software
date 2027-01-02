import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { rawRecord, rawRecords, str } from '@/lib/finance/system';
import { STEP_TRIGGERS } from '@/lib/metadata/marketing-objects';
import { canMarket } from '@/lib/marketing/common';
import { journeyStats, journeySteps, type Step, type StepStats } from '@/lib/marketing/journeys';
import { addJourneyStep, journeyStatus, journeyTest, journeyTestNext } from '@/lib/marketing/actions';
import { MiniForm, type FormField } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';
import { ConfirmActionButton } from '@/components/marketing/confirm-action-button';
import { Empty, one, Section, TD, TH, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Journey' };

const ACTIONS = ['Send Email', 'Send SMS', 'Send WhatsApp', 'Wait', 'Update Record', 'Add to Mailing List', 'Create Enquiry', 'Create Follow-up for Sales', 'End Journey'];

/** A journey as a tree of steps, with what each step did, test runs, and starting / pausing it. */
export default function JourneyPage(props: PageProps<'/app/[app]/journeys/[id]'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Journey {...props} />
    </Suspense>
  );
}

const opts = (rows: { id: string; name: string }[], none = '—') => [{ value: '', label: none }, ...rows.map((r) => ({ value: r.id, label: r.name }))];

async function Journey({ params, searchParams }: PageProps<'/app/[app]/journeys/[id]'>) {
  const { app, id } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'MarketingJourney').read) notFound();
  const orgId = cu.org.id;
  const j = await rawRecord(orgId, 'MarketingJourney', id);
  if (!j) notFound();
  const appHref = `/app/${app}`;
  const tests = one(sp.tests) === '1';
  const [steps, stats] = await Promise.all([journeySteps(orgId, id), journeyStats(orgId, id, tests)]);
  const edit = canMarket(cu) && objectAccess(cu, 'JourneyStep').edit;
  const status = str(j.data.status) || 'Draft';
  const filter = await rawRecord(orgId, 'MarketingFilter', j.data.recipientFilter);
  const [emails, smss, templates, lists] = await Promise.all([
    rawRecords(orgId, 'EmailCampaign', undefined, 500),
    rawRecords(orgId, 'SmsCampaign', undefined, 500),
    rawRecords(orgId, 'WhatsappTemplate', undefined, 500),
    rawRecords(orgId, 'MailingList', undefined, 500),
  ]);
  const stepFields = (parent: string): FormField[] => [
    { name: 'action', label: 'What it does', type: 'select', options: ACTIONS.map((a) => ({ value: a, label: a })) },
    { name: 'name', label: 'Name (optional)' },
    { name: 'parentStep', label: 'After', type: 'select', options: [{ value: '', label: 'The person enters the journey' }, ...steps.map((s) => ({ value: s.r.id, label: s.r.name }))], defaultValue: parent },
    { name: 'trigger', label: 'When', type: 'select', options: STEP_TRIGGERS.map((t) => ({ value: t, label: t })) },
    { name: 'waitDays', label: 'Wait days', type: 'number' },
    { name: 'waitHours', label: 'Plus hours', type: 'number' },
    { name: 'emailCampaign', label: 'Email (for Send Email)', type: 'select', options: opts(emails) },
    { name: 'smsCampaign', label: 'SMS (for Send SMS)', type: 'select', options: opts(smss) },
    { name: 'whatsappTemplate', label: 'WhatsApp template', type: 'select', options: opts(templates.filter((t) => str(t.data.status) === 'Approved')) },
    { name: 'mailingList', label: 'Mailing list (for Add to list)', type: 'select', options: opts(lists) },
    { name: 'updateField', label: 'Field to update (API name)', placeholder: 'rating' },
    { name: 'updateValue', label: 'New value, or =formula', placeholder: '=score + 10' },
    { name: 'condition', label: 'Only if (=formula, optional)', placeholder: '=city = "Pune"' },
    { name: 'content', label: 'Notes for sales (follow-up)', type: 'textarea' },
  ];
  const children = (parent: string | null) => steps.filter((s) => s.parent === parent);
  const zero: StepStats = { done: 0, skipped: 0, failed: 0, sent: 0, opened: 0, clicked: 0, replied: 0, bounced: 0 };
  const wait = (s: Step) => {
    const h = Math.round(s.waitMs / 3600_000);
    return h ? (h % 24 ? `${h} h` : `${h / 24} day${h === 24 ? '' : 's'}`) : 'straight away';
  };

  function Node({ s, depth }: { s: Step; depth: number }) {
    const st = stats.steps.get(s.r.id) ?? zero;
    const sends = ['Send Email', 'Send SMS', 'Send WhatsApp'].includes(str(s.r.data.action));
    return (
      <li className="space-y-2">
        <div className="card flex flex-wrap items-start justify-between gap-3 p-3" style={{ marginLeft: depth ? 0 : undefined }}>
          <div>
            <p className="text-xs text-muted">
              {s.trigger} · {wait(s)}
            </p>
            <Link href={`${appHref}/JourneyStep/${s.r.id}`} className="font-medium text-el hover:underline">
              {s.r.name}
            </Link>
            <p className="text-xs text-muted">{str(s.r.data.action)}</p>
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            <span>
              <b>{st.done}</b> done
            </span>
            {st.skipped > 0 && <span className="text-muted">{st.skipped} skipped</span>}
            {st.failed > 0 && <span className="text-red-700">{st.failed} failed</span>}
            {sends && (
              <>
                <span>{st.sent} sent</span>
                <span>{st.opened} opened</span>
                <span>{st.clicked} clicked</span>
                <span>{st.replied} replied</span>
                {st.bounced > 0 && <span className="text-red-700">{st.bounced} bounced</span>}
              </>
            )}
          </div>
          {edit && <MiniForm action={addJourneyStep.bind(null, j!.id) as never} label="+ Next step" submit="Add" busy="Adding…" fields={stepFields(s.r.id)} />}
        </div>
        {children(s.r.id).length > 0 && (
          <ul className="ml-6 space-y-2 border-l-2 border-dashed border-line pl-4">
            {children(s.r.id).map((c) => (
              <Node key={c.r.id} s={c} depth={depth + 1} />
            ))}
          </ul>
        )}
      </li>
    );
  }

  const testRuns = (await rawRecords(orgId, 'JourneyParticipant', undefined, 5000)).filter((p) => p.data.journey === id && p.data.isTest === true).slice(-10);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted">
            <Link href={`${appHref}/MarketingJourney/${j.id}`} className="underline">
              Journey record
            </Link>{' '}
            · {status}
          </p>
          <h1 className="text-2xl font-semibold">{j.name}</h1>
          <p className="text-sm text-muted">
            Starts when: {str(j.data.entryTrigger) || '—'}
            {filter ? ` · filter “${filter.name}”` : ''}
            {j.data.allowReentry === true ? ' · people can go through it again' : ''}
          </p>
        </div>
        {edit && (
          <div className="flex flex-wrap gap-2">
            {hasSystemPermission(cu, 'sendBulkEmail') && status !== 'Active' && status !== 'Ended' && <ActionButton primary action={journeyStatus.bind(null, j.id, 'Active')} label={status === 'Paused' ? 'Resume' : 'Start'} busy="Starting…" />}
            {status === 'Active' && <ActionButton action={journeyStatus.bind(null, j.id, 'Paused')} label="Pause" busy="Pausing…" />}
            {status !== 'Ended' && status !== 'Draft' && <ConfirmActionButton action={journeyStatus.bind(null, j.id, 'Ended')} label="End" busy="Ending…" confirm="End this journey? People in it stop getting its steps, and it can't be restarted." />}
          </div>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="In the journey now" value={stats.running} />
        <Tile label="Completed" value={stats.completed} />
        <Tile label="Left early" value={stats.exited} />
        <Tile label="Showing" value={tests ? 'Test runs' : 'Real people'} href={`${appHref}/journeys/${id}${tests ? '' : '?tests=1'}`} hint="Click to switch" />
      </div>
      <Section title="Steps" hint="Each step runs after the one above it. Branch on whether the email above was opened, clicked, replied or bounced." action={edit ? <MiniForm action={addJourneyStep.bind(null, j.id) as never} label="+ First step" submit="Add" busy="Adding…" fields={stepFields('')} /> : undefined}>
        {steps.length ? (
          <ul className="space-y-2 p-4">
            {children(null).map((s) => (
              <Node key={s.r.id} s={s} depth={0} />
            ))}
          </ul>
        ) : (
          <Empty text="No steps yet. Add a first step: for example, send a welcome email straight away." />
        )}
      </Section>
      {edit && (
        <Section
          title="Test mode"
          hint="Put one person (a contact, an enquiry, or yourself) through the journey without waiting. Messages really go out; record updates are only shown, not made."
          action={<MiniForm action={testFromForm.bind(null, j.id) as never} label="Start a test run" submit="Start" busy="Starting…" fields={[{ name: 'who', label: 'Email or mobile of the test person', required: true, defaultValue: cu.user.email ?? '' }]} />}
        >
          {testRuns.length ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={TH}>Test person</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Steps done</th>
                  <th className={TH} />
                </tr>
              </thead>
              <tbody>
                {testRuns.map((p) => (
                  <tr key={p.id} className="border-t border-line align-top">
                    <td className={TD}>{p.name}</td>
                    <td className={TD}>{str(p.data.status)}</td>
                    <td className={`${TD} whitespace-pre-line text-xs`}>{str(p.data.history) || '—'}</td>
                    <td className={TD}>{str(p.data.status) === 'Running' && <ActionButton action={journeyTestNext.bind(null, p.id)} label="Run next steps" busy="Running…" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No test runs yet." />
          )}
        </Section>
      )}
    </div>
  );
}

async function testFromForm(id: string, input: { who?: string }) {
  'use server';
  return journeyTest(id, str(input?.who));
}
