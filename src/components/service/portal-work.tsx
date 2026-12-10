/** The customer portal's service part: their tickets (open one, answer one) and their projects' progress. Server component. */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { rawRecords, str } from '@/lib/finance/system';
import { formatDateIN } from '@/lib/india';
import type { PublicResult } from '@/lib/service/public-actions';
import { nowMs } from '@/lib/service/views';
import { MiniForm } from '@/components/manufacturing/mfg-controls';

const OPEN = ['New', 'Assigned', 'In Progress', 'Waiting on Customer', 'Escalated'];

export async function PortalWork({ orgId, customerId, newTicket, reply }: { token: string; orgId: string; customerId: string; newTicket: (input: { subject?: string; description?: string; priority?: string }) => Promise<PublicResult>; reply: (ticketId: string, input: { text?: string }) => Promise<PublicResult> }) {
  const [tickets, teams, projects] = await Promise.all([
    rawRecords(orgId, 'Ticket', sql`${records.data}->>'customer' = ${customerId}`, 200),
    rawRecords(orgId, 'HelpdeskTeam', undefined, 50),
    rawRecords(orgId, 'Project', sql`${records.data}->>'customer' = ${customerId} and coalesce(${records.data}->>'status', '') not in ('Cancelled')`, 50),
  ]);
  const canOpen = !teams.length || teams.some((t) => t.data.isActive !== false && t.data.portalTickets !== false);
  const tasks = projects.length ? await rawRecords(orgId, 'ProjectTask', sql`${records.data}->>'project' = any(${`{${projects.map((p) => p.id).join(',')}}`}::text[])`, 5000) : [];
  const recent = tickets.filter((t) => OPEN.includes(str(t.data.status)) || nowMs() - Date.parse(str(t.data.resolvedAt) || '1970-01-01') < 60 * 86400000).sort((a, b) => b.name.localeCompare(a.name));
  return (
    <>
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3">
          <h2 className="font-semibold">Support tickets</h2>
          {canOpen && (
            <MiniForm
              action={newTicket}
              label="Open a ticket"
              submit="Send"
              busy="Sending…"
              primary
              fields={[
                { name: 'subject', label: 'What is it about?', type: 'text', required: true },
                { name: 'description', label: 'Details', type: 'textarea' },
                { name: 'priority', label: 'How urgent', type: 'select', options: ['Medium', 'Low', 'High'].map((v) => ({ value: v, label: v })) },
              ]}
            />
          )}
        </div>
        {recent.length ? (
          <ul className="divide-y divide-line">
            {recent.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <span className="font-medium">
                    {t.name} · {str(t.data.subject)}
                  </span>
                  <p className="text-xs text-muted">{[str(t.data.status), str(t.data.resolvedAt) ? `resolved ${formatDateIN(str(t.data.resolvedAt))}` : ''].filter(Boolean).join(' · ')}</p>
                </div>
                {str(t.data.status) !== 'Closed' && <MiniForm action={reply.bind(null, t.id)} label="Reply" submit="Send" busy="Sending…" fields={[{ name: 'text', label: 'Your message', type: 'textarea', required: true }]} />}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-4 text-sm text-muted">No tickets. {canOpen ? 'Open one if you need help.' : ''}</p>
        )}
      </section>
      {projects.length > 0 && (
        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-5 py-3 font-semibold">Projects</h2>
          <ul className="divide-y divide-line">
            {projects.map((p) => {
              const mine = tasks.filter((t) => t.data.project === p.id && !t.data.isPrivate && !t.data.archived);
              const done = mine.filter((t) => str(t.data.status) === 'Done').length;
              const milestones = mine.filter((t) => t.data.isMilestone === true);
              return (
                <li key={p.id} className="space-y-1 px-5 py-3 text-sm">
                  <div className="flex justify-between gap-2">
                    <b>{p.name}</b>
                    <span className="text-xs text-muted">
                      {str(p.data.status)}
                      {str(p.data.endDate) ? ` · due ${formatDateIN(str(p.data.endDate))}` : ''}
                    </span>
                  </div>
                  <div className="h-2 rounded bg-gray-100">
                    <div className="h-2 rounded bg-el" style={{ width: `${mine.length ? Math.round((done / mine.length) * 100) : 0}%` }} />
                  </div>
                  <p className="text-xs text-muted">
                    {done} of {mine.length} tasks done
                  </p>
                  {milestones.length > 0 && (
                    <ul className="text-xs">
                      {milestones.map((m) => (
                        <li key={m.id}>
                          {str(m.data.status) === 'Done' ? '✓' : '◆'} {m.name}
                          {str(m.data.dueDate) ? ` · ${formatDateIN(str(m.data.dueDate))}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
