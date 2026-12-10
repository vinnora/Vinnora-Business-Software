/**
 * Service additions to record pages. Buttons: start / stop a timer and log time on tasks, tickets,
 * projects and job cards; a task into a ticket; reply to a ticket's customer (canned responses
 * expand); what a ticket turns into (credit note, return, repair, field visit, coupon, invoice of its
 * hours); a project from a sales order; planning a field visit; repeating, taking or giving up a
 * shift; a booking page's link. Panels: a ticket's SLA clock. Server components.
 */
import Link from 'next/link';
import type { CurrentUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import type { RecordView } from '@/lib/data/records';
import { isId, num, rawRecords, str } from '@/lib/finance/system';
import { eqData } from '@/lib/inventory/stock';
import { employeeOfUser } from '@/lib/hr/common';
import {
  giveUpShiftAction,
  logTime,
  planJobCardAction,
  projectFromSalesOrderAction,
  replyToTicket,
  repeatShiftAction,
  startTimerAction,
  stopTimerAction,
  takeOpenShiftAction,
  taskToTicketAction,
  ticketAction,
} from '@/lib/service/actions';
import { runningTimer } from '@/lib/service/timesheets';
import { nowMs } from '@/lib/service/views';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';

type CU = NonNullable<CurrentUser>;
const TIMED: Record<string, 'task' | 'ticket' | 'project' | 'jobCard'> = { ProjectTask: 'task', Ticket: 'ticket', Project: 'project', JobCard: 'jobCard' };

async function TimeButtons({ cu, object, id }: { cu: CU; object: string; id: string }) {
  const key = TIMED[object];
  if (!key || !objectAccess(cu, 'Timesheet').create) return null;
  const running = await runningTimer(cu.org.id, cu.user.id);
  const here = running && running.data[key] === id;
  return (
    <>
      {here ? (
        <ActionButton action={stopTimerAction.bind(null, undefined)} label="Stop timer" busy="Stopping…" primary />
      ) : (
        <ActionButton action={startTimerAction.bind(null, { [key]: id })} label={running ? 'Switch timer here' : 'Start timer'} busy="Starting…" title={running ? 'Stops the timer running elsewhere and starts one here.' : undefined} />
      )}
      <MiniForm
        action={logTime.bind(null, { [key]: id })}
        label="Log time"
        submit="Log"
        busy="Logging…"
        fields={[
          { name: 'hours', label: 'Time spent', type: 'text', placeholder: '1:30 or 1.5', required: true },
          { name: 'day', label: 'Day', type: 'date', defaultValue: new Date(nowMs() + 330 * 60000).toISOString().slice(0, 10) },
          { name: 'description', label: 'What you did', type: 'text' },
        ]}
      />
    </>
  );
}

export async function ServiceButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const edit = record.access.edit;
  return (
    <>
      <TimeButtons cu={cu} object={object} id={id} />
      {object === 'Project' && (
        <Link href={`${appHref}/projects/${id}`} className="btn-primary">
          Open project
        </Link>
      )}
      {object === 'ProjectTask' && isId(v.project) && (
        <Link href={`${appHref}/projects/${str(v.project)}`} className="btn-secondary">
          Project board
        </Link>
      )}
      {object === 'ProjectTask' && edit && !isId(v.ticket) && objectAccess(cu, 'Ticket').create && <ActionButton action={taskToTicketAction.bind(null, id)} label="Turn into ticket" busy="Converting…" title="Makes a helpdesk ticket from this task and archives the task." />}
      {object === 'Ticket' && edit && <TicketButtons cu={cu} id={id} values={v} />}
      {object === 'SalesOrder' && objectAccess(cu, 'Project').create && !['Draft', 'Cancelled'].includes(str(v.status)) && (await rawRecords(cu.org.id, 'Project', eqData('salesOrder', id), 1)).length === 0 && (
        <ActionButton action={projectFromSalesOrderAction.bind(null, id)} label="Make project" busy="Making…" title="A project with a task for each service line, its hours allocated." />
      )}
      {object === 'JobCard' && objectAccess(cu, 'Shift').create && <PlanVisit cu={cu} id={id} />}
      {object === 'Shift' && <ShiftButtons cu={cu} id={id} values={v} edit={edit} />}
      {object === 'ChatConversation' && (
        <Link href={`${appHref}/livechat?c=${id}`} className="btn-primary">
          Open in Live Chat
        </Link>
      )}
      {object === 'AppointmentType' && str(v.slug) && (
        <a href={`${await siteOrigin()}/book/${cu.org.id}/${str(v.slug)}`} target="_blank" rel="noreferrer" className="btn-secondary">
          Open booking page
        </a>
      )}
    </>
  );
}

async function TicketButtons({ cu, id, values: v }: { cu: CU; id: string; values: Record<string, unknown> }) {
  const can = (o: string) => objectAccess(cu, o).create;
  const products = can('RepairOrder') ? (await rawRecords(cu.org.id, 'Product', undefined, 300)).map((p) => ({ value: p.id, label: p.name })) : [];
  return (
    <>
      <MiniForm
        action={replyToTicket.bind(null, id)}
        label="Reply to customer"
        submit="Send"
        busy="Sending…"
        primary
        fields={[
          { name: 'channel', label: 'By', type: 'select', options: ['Email', 'WhatsApp', 'SMS'].map((x) => ({ value: x, label: x })) },
          { name: 'text', label: 'Message', type: 'textarea', required: true, hint: 'Type :shortcut for a canned response.' },
        ]}
      />
      {can('CreditNote') && isId(v.customer) && (
        <MiniForm action={ticketAction.bind(null, id, 'credit')} label="Refund" submit="Make credit note" busy="Making…" fields={[{ name: 'amount', label: 'Amount (₹, before GST)', type: 'number', required: true }]} />
      )}
      {can('ReturnOrder') && isId(v.customer) && <ActionButton action={ticketAction.bind(null, id, 'return', undefined)} label="Return" busy="Making…" title="A return order for the customer, from this ticket." />}
      {can('RepairOrder') && (
        <MiniForm action={ticketAction.bind(null, id, 'repair')} label="Repair" submit="Make repair order" busy="Making…" fields={[{ name: 'product', label: 'Product', type: 'select', options: [{ value: '', label: 'From the installed product' }, ...products] }]} />
      )}
      {can('JobCard') && <ActionButton action={ticketAction.bind(null, id, 'visit', undefined)} label="Field visit" busy="Making…" title="A job card for a technician visit." />}
      {can('Promotion') && isId(v.customer) && (
        <MiniForm
          action={ticketAction.bind(null, id, 'coupon')}
          label="Coupon"
          submit="Make and send"
          busy="Making…"
          fields={[
            { name: 'percent', label: 'Percent off', type: 'number', defaultValue: '10' },
            { name: 'amount', label: 'Or ₹ off', type: 'number' },
            { name: 'days', label: 'Valid for (days)', type: 'number', defaultValue: '30' },
          ]}
        />
      )}
      {can('Invoice') && v.billable === true && isId(v.customer) && <ActionButton action={ticketAction.bind(null, id, 'invoice', undefined)} label="Invoice time" busy="Invoicing…" title="An invoice for the approved hours logged on this ticket." />}
    </>
  );
}

async function PlanVisit({ cu, id }: { cu: CU; id: string }) {
  const emps = (await rawRecords(cu.org.id, 'Employee', undefined, 2000)).filter((e) => !['Resigned', 'Terminated'].includes(str(e.data.status)));
  return (
    <MiniForm
      action={planJobCardAction.bind(null, id)}
      label="Plan visit"
      submit="Plan"
      busy="Planning…"
      fields={[
        { name: 'employee', label: 'Technician', type: 'select', options: [{ value: '', label: 'Open (anyone can take it)' }, ...emps.map((e) => ({ value: e.id, label: e.name }))] },
        { name: 'day', label: 'Day', type: 'date', required: true },
        { name: 'start', label: 'From (hh:mm)', type: 'text', defaultValue: '10:00' },
        { name: 'hours', label: 'Hours', type: 'number', defaultValue: '2' },
      ]}
    />
  );
}

async function ShiftButtons({ cu, id, values: v, edit }: { cu: CU; id: string; values: Record<string, unknown>; edit: boolean }) {
  const me = await employeeOfUser(cu.org.id, cu.user.id);
  const mine = me && v.employee === me.id;
  return (
    <>
      {!isId(v.employee) && me && <ActionButton action={takeOpenShiftAction.bind(null, id)} label="Take this shift" busy="Taking…" primary />}
      {mine && !['Done', 'Cancelled'].includes(str(v.status)) && (
        <MiniForm action={giveUpShiftAction.bind(null, id)} label="Give up shift" submit="Give it up" busy="…" fields={[{ name: 'reason', label: 'Why (your manager sees this)', type: 'textarea' }]} />
      )}
      {edit && objectAccess(cu, 'Shift').create && (
        <MiniForm
          action={repeatShiftAction.bind(null, id)}
          label="Repeat"
          submit="Repeat"
          busy="Copying…"
          fields={[
            { name: 'every', label: 'Every', type: 'select', options: [{ value: 'week', label: 'Week' }, { value: 'day', label: 'Day' }] },
            { name: 'times', label: 'How many times', type: 'number', defaultValue: '4' },
          ]}
        />
      )}
    </>
  );
}

const fmt = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');

export async function ServicePanels({ object, record }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  if (object !== 'Ticket') return null;
  const v = record.values;
  const first = str(v.firstResponseDue);
  const due = str(v.resolutionDue);
  if (!first && !due) return null;
  const open = !['Resolved', 'Closed'].includes(str(v.status));
  const left = due ? Date.parse(due) - nowMs() : 0;
  const late = open && due && left < 0;
  return (
    <section className={`card p-4 text-sm ${late || v.slaBreached ? 'border-red-300' : ''}`}>
      <h2 className="mb-2 font-semibold">Service level</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        <dt className="text-muted">First reply due</dt>
        <dd>
          {fmt(first)} {str(v.firstResponseAt) ? <span className="text-emerald-700">· replied {fmt(str(v.firstResponseAt))}</span> : open && first && Date.parse(first) < nowMs() ? <span className="text-red-700">· late</span> : null}
        </dd>
        <dt className="text-muted">Resolve by</dt>
        <dd className={late ? 'font-semibold text-red-700' : ''}>
          {fmt(due)}
          {open && due ? ` · ${late ? 'late by' : 'in'} ${Math.round(Math.abs(left) / 3600000)} h` : ''}
        </dd>
        {v.slaBreached === true && (
          <>
            <dt className="text-muted">SLA</dt>
            <dd className="text-red-700">Breached</dd>
          </>
        )}
        {num(v.hoursSpent) > 0 && (
          <>
            <dt className="text-muted">Time logged</dt>
            <dd>{num(v.hoursSpent)} h</dd>
          </>
        )}
      </dl>
    </section>
  );
}
