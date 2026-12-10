/**
 * Calls from a cloud telephony service (Exotel, Knowlarity, MyOperator, Twilio…): set its "call
 * ended" webhook to this address. Fields are read from the query string, a form or JSON, under the
 * common names: From / CallFrom / caller, To / CallTo, Direction, Status / DialCallStatus, Duration /
 * DialCallDuration, RecordingUrl, AgentEmail.
 *
 *  - a caller we know: the call is logged on their open enquiry, open deal or contact;
 *  - a missed incoming call also queues a call back for the record's owner (today, high priority);
 *  - an unknown caller becomes an enquiry (source Phone Call) with a call back queued.
 *
 * The address is on Settings → Sales.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { RecordError } from '@/lib/data/records';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { adminContext, num, rawRecord, str } from '@/lib/finance/system';
import { findPerson, logOn, logTarget, mobileKey, queueCall, receiveLead } from '@/lib/sales/inbound';

async function params(req: NextRequest): Promise<Record<string, string>> {
  const out: Record<string, string> = Object.fromEntries(req.nextUrl.searchParams.entries());
  if (req.method !== 'POST') return out;
  const type = req.headers.get('content-type') ?? '';
  try {
    if (type.includes('json')) Object.assign(out, Object.fromEntries(Object.entries((await req.json()) as Record<string, unknown>).map(([k, v]) => [k, str(v)])));
    else if (type.includes('form')) for (const [k, v] of (await req.formData()).entries()) if (typeof v === 'string') out[k] = v;
  } catch {
    // Query string only.
  }
  return out;
}

const pick = (p: Record<string, string>, ...keys: string[]) => keys.map((k) => p[k] ?? p[k.toLowerCase()]).find((v) => v !== undefined && v !== '') ?? '';

/** Telephony statuses → the call outcomes used in the CRM. */
function outcomeOf(status: string, seconds: number) {
  const s = status.toLowerCase();
  if (/busy/.test(s)) return 'Busy';
  if (/no[-_ ]?answer|missed|not[-_ ]?answered|cancel|failed/.test(s)) return 'No Answer';
  if (/complete|answered|connected/.test(s) || seconds > 0) return 'Answered';
  return 'No Answer';
}

async function handle(req: NextRequest, ctx: RouteContext<'/api/inbound/calls/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token, 'calls');
  const admin = orgId ? await adminContext(orgId) : null;
  if (!orgId || !admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const p = await params(req);
  const direction = pick(p, 'Direction', 'CallType', 'direction').toLowerCase();
  const outgoing = /out/.test(direction);
  const other = outgoing ? pick(p, 'To', 'CallTo', 'DialWhomNumber', 'customer_number') : pick(p, 'From', 'CallFrom', 'caller', 'caller_number', 'customer_number');
  if (mobileKey(other).length < 10) return NextResponse.json({ ok: true, ignored: 'no phone number' });
  const seconds = num(pick(p, 'DialCallDuration', 'Duration', 'duration', 'CallDuration'));
  const outcome = outcomeOf(pick(p, 'DialCallStatus', 'Status', 'CallStatus', 'status'), seconds);
  const recording = pick(p, 'RecordingUrl', 'recording_url');
  const notes = [`${outgoing ? 'Outgoing' : 'Incoming'} call ${outgoing ? 'to' : 'from'} ${other}`, seconds ? `Duration: ${Math.floor(seconds / 60)} min ${seconds % 60} s` : '', recording && /^https:\/\//.test(recording) ? `Recording: ${recording}` : '']
    .filter(Boolean)
    .join('\n');
  const missed = !outgoing && outcome !== 'Answered';

  try {
    const match = await findPerson(orgId, '', other);
    if (match) {
      const target = await logTarget(orgId, match);
      await logOn(admin, target, { type: 'Call', subject: `${missed ? 'Missed call' : outgoing ? 'Call' : 'Incoming call'}: ${target.name}`, notes, outcome });
      if (missed) {
        const rec = await rawRecord(orgId, target.object, target.id);
        await queueCall(admin, target, rec?.ownerId ?? null, `Call back: ${target.name}`);
      }
      return NextResponse.json({ ok: true, action: 'logged', object: target.object, id: target.id });
    }
    if (outgoing) return NextResponse.json({ ok: true, ignored: 'outgoing call to an unknown number' });
    const r = await receiveLead(admin, { lastName: `Caller ${other}`, mobile: other, source: 'Phone Call', message: notes });
    const rec = await rawRecord(orgId, r.object, r.id);
    await logOn(admin, { object: r.object, id: r.id }, { type: 'Call', subject: `${missed ? 'Missed call' : 'Incoming call'}: ${rec?.name ?? other}`, notes, outcome });
    await queueCall(admin, { object: r.object, id: r.id, name: rec?.name ?? other }, rec?.ownerId ?? null, `Call back: new caller ${other}`);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
    return NextResponse.json({ ok: false, error: e.message });
  }
}

export const GET = handle;
export const POST = handle;
