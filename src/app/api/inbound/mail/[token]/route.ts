/**
 * The sales mail gateway. Point an inbound email service (Postmark, SendGrid Inbound Parse, Mailgun)
 * at this address and forward or BCC sales mail to its alias:
 *
 *  - a document number in the subject (QTN-00012, SO-00031, INV-00007, a deal's name…) logs the mail
 *    and its attachments on that record;
 *  - mail to a support team's inbox becomes a ticket; to a project's alias, a task of the project;
 *  - otherwise mail from a known person is logged on their open enquiry, open deal or contact;
 *  - mail from anyone else becomes a new enquiry (source Email). When it was sent to a sales team's
 *    email alias, the enquiry goes to that team.
 *
 * The address is on Settings → Sales. Formats accepted: see lib/finance/capture/inbound-email.ts.
 */
import { sql } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { records } from '@/lib/db/schema';
import { RecordError } from '@/lib/data/records';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { readInboundEmail, senderAddress } from '@/lib/finance/capture/inbound-email';
import { adminContext, rawRecords, str } from '@/lib/finance/system';
import { attachFiles, findPerson, logOn, logTarget, receiveLead } from '@/lib/sales/inbound';
import { reportError } from '@/lib/ops/report';

/** Objects a mail can be filed on by the number in its subject. */
const NUMBERED = ['Quotation', 'SalesOrder', 'Invoice', 'Deal', 'Ticket'];

export async function POST(req: NextRequest, ctx: RouteContext<'/api/inbound/mail/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token, 'mail');
  const admin = orgId ? await adminContext(orgId) : null;
  if (!orgId || !admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const mail = await readInboundEmail(req);
  if (!mail) return NextResponse.json({ error: 'Could not read the email' }, { status: 400 });
  const from = senderAddress(mail.from);
  const notes = [`From: ${mail.from}`, mail.to && `To: ${mail.to}`, '', mail.text.trim()].filter((x) => x !== undefined && x !== '').join('\n');
  const subject = mail.subject.trim() || '(no subject)';

  // A reply to a marketing email counts as replied (journeys branch on it, A/B tests can pick on it).
  if (from.includes('@')) await (await import('@/lib/marketing/tracking')).markReplied(orgId, from).catch((e) => reportError('marketing reply', e));
  try {
    // 1. A document number in the subject.
    const numbers = [...new Set(subject.match(/\b[A-Z]{2,6}-\d{3,}\b/g) ?? [])];
    for (const n of numbers) {
      for (const object of NUMBERED) {
        const [rec] = await rawRecords(orgId, object, sql`${records.name} = ${n}`, 1);
        if (!rec) continue;
        const target = { object, id: rec.id };
        await logOn(admin, target, { type: 'Email', subject: `Email: ${subject}`, notes });
        const files = await attachFiles(admin, object, rec.id, mail.files);
        return NextResponse.json({ ok: true, action: 'logged', object, id: rec.id, files });
      }
    }
    // 2. Sent to a support team's inbox (a ticket) or a project's alias (a task).
    if (from.includes('@')) {
      const display = /^s*"?([^"<]+?)"?s*</.exec(mail.from)?.[1]?.trim() ?? '';
      const { routeServiceMail } = await import('@/lib/service/helpdesk');
      const routed = await routeServiceMail(admin, { from, fromName: display, to: mail.to, subject, text: mail.text });
      if (routed) {
        const files = await attachFiles(admin, routed.object, routed.id, mail.files);
        return NextResponse.json({ ok: true, action: 'created', ...routed, files });
      }
    }
    // 3. A person we know.
    const match = from.includes('@') ? await findPerson(orgId, from, '') : null;
    if (match) {
      const target = await logTarget(orgId, match);
      await logOn(admin, target, { type: 'Email', subject: `Email: ${subject}`, notes });
      const files = await attachFiles(admin, target.object, target.id, mail.files);
      return NextResponse.json({ ok: true, action: 'logged', object: target.object, id: target.id, files });
    }
    if (!from.includes('@')) return NextResponse.json({ ok: true, ignored: 'no sender' });
    // 4. Someone new: an enquiry, for the team whose alias it was sent to.
    const to = mail.to.toLowerCase();
    const team = to ? (await rawRecords(orgId, 'SalesTeam', undefined, 200)).find((t) => str(t.data.emailAlias) && to.includes(str(t.data.emailAlias).toLowerCase())) : undefined;
    const display = /^\s*"?([^"<]+?)"?\s*</.exec(mail.from)?.[1]?.trim() ?? '';
    const [first, ...rest] = display.split(/\s+/);
    const r = await receiveLead(admin, {
      firstName: rest.length ? first : undefined,
      lastName: rest.length ? rest.join(' ') : first || undefined,
      email: from,
      source: 'Email',
      requirement: subject.slice(0, 255),
      message: mail.text.trim().slice(0, 5000) || undefined,
      team: team?.id,
    });
    const files = await attachFiles(admin, r.object, r.id, mail.files);
    return NextResponse.json({ ok: true, ...r, files });
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
    // A 200 so the email service doesn't retry something that can't succeed.
    return NextResponse.json({ ok: false, error: e.message });
  }
}
