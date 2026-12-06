'use server';

/** Quick logging from a record page: a call that happened, a follow-up to do, or a meeting. */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { getRecord, RecordError, saveRecord } from '@/lib/data/records';
import { dateFromToday } from '@/lib/india';
import { CALL_OUTCOMES } from '@/lib/metadata/standard-objects';

const SAFE = /^[A-Za-z0-9_]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;

export interface LogInput {
  kind: 'call' | 'followup' | 'meeting';
  subject: string;
  notes?: string;
  /** Follow-up: due date (YYYY-MM-DD). */
  dueDate?: string;
  /** Meeting: start (datetime-local value, India time) and length in minutes. */
  startAt?: string;
  minutes?: number;
  /** Call: how it went (Answered, Busy, Call Back Later…). */
  outcome?: string;
  /** Call: when to call or follow up next (datetime-local value, India time). Creates an open follow-up. */
  nextAt?: string;
}

export type LogResult = { ok: true } | { ok: false; error: string };

/** "2026-12-06T10:30" typed in India → ISO. */
function istToIso(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const d = new Date(`${local}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function logActivity(objectApi: string, recordId: string, appHref: string, input: LogInput): Promise<LogResult> {
  const cu = await requireUser();
  if (!SAFE.test(objectApi) || !UUID_RE.test(recordId)) return { ok: false, error: 'Invalid request' };
  try {
    const { record } = await getRecord(cu, objectApi, recordId);
    const subject = (input.subject || '').trim().slice(0, 255);
    const notes = (input.notes || '').trim().slice(0, 5000);
    const link: Record<string, unknown> = { relatedObject: objectApi, relatedId: recordId };
    if (objectApi === 'Contact') link.contact = recordId;
    else if (typeof record.values.contact === 'string') link.contact = record.values.contact;
    else if (typeof record.values.primaryContact === 'string') link.contact = record.values.primaryContact;
    const name = String(record.values.name || '');

    if (input.kind === 'meeting') {
      const start = istToIso(input.startAt || '');
      if (!start) return { ok: false, error: 'Choose when the meeting starts' };
      const minutes = Math.min(Math.max(Math.round(input.minutes || 30), 5), 600);
      await saveRecord(cu, 'Meeting', null, {
        ...link,
        name: subject || `Meeting: ${name}`,
        startAt: start,
        endAt: new Date(new Date(start).getTime() + minutes * 60_000).toISOString(),
        agenda: notes || undefined,
      });
    } else if (input.kind === 'call') {
      const outcome = CALL_OUTCOMES.some((o) => o.value === input.outcome) ? input.outcome : undefined;
      const next = input.nextAt ? istToIso(input.nextAt) : null;
      if (input.nextAt && !next) return { ok: false, error: 'Choose a valid date and time for the next follow-up' };
      await saveRecord(cu, 'FollowUp', null, {
        ...link,
        name: subject || `Call with ${name}${outcome && outcome !== 'Answered' ? ` (${outcome})` : ''}`,
        type: 'Call',
        callOutcome: outcome,
        status: 'Completed',
        dueDate: dateFromToday(cu.org.timezone, 0),
        comments: notes || undefined,
      });
      if (next && input.nextAt) {
        await saveRecord(cu, 'FollowUp', null, {
          ...link,
          name: outcome === 'Answered' || !outcome ? `Follow up: ${name}` : `Call back: ${name}`,
          type: 'Call',
          status: 'Open',
          dueDate: input.nextAt.slice(0, 10),
          reminderAt: next,
        });
      }
    } else {
      if (input.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) return { ok: false, error: 'Choose a valid due date' };
      await saveRecord(cu, 'FollowUp', null, {
        ...link,
        name: subject || `Follow up: ${name}`,
        status: 'Open',
        dueDate: input.dueDate || dateFromToday(cu.org.timezone, 1),
        comments: notes || undefined,
      });
    }
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
  revalidatePath(`${appHref}/${objectApi}/${recordId}`);
  return { ok: true };
}

/** Mark one of my follow-ups done (Today screen). */
export async function completeFollowUp(appHref: string, id: string): Promise<LogResult> {
  const cu = await requireUser();
  if (!UUID_RE.test(id)) return { ok: false, error: 'Invalid request' };
  try {
    await saveRecord(cu, 'FollowUp', id, { status: 'Completed' });
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
  revalidatePath(appHref);
  return { ok: true };
}
