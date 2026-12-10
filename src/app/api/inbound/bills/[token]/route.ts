/**
 * Email-in for vendor bills. Point an inbound email service at this address (shown on the Scan Bills
 * page); every PDF or image attached to an email becomes a document that is read into a draft bill.
 * Formats accepted: see lib/finance/capture/inbound-email.ts.
 */
import { after, NextResponse, type NextRequest } from 'next/server';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { readInboundEmail } from '@/lib/finance/capture/inbound-email';
import { kickBillQueue } from '@/lib/finance/capture/process';
import { BillFileError, billType, storeBillFile } from '@/lib/finance/capture/store';
import { adminContext } from '@/lib/finance/system';

const MAX_ATTACHMENTS = 50;

export async function POST(req: NextRequest, ctx: RouteContext<'/api/inbound/bills/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token);
  if (!orgId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const cu = await adminContext(orgId);
  if (!cu) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const mail = await readInboundEmail(req);
  if (!mail) return NextResponse.json({ error: 'Could not read the email' }, { status: 400 });
  const { from, subject, files } = mail;

  const bills = files.filter((f) => billType(f.name, f.type)).slice(0, MAX_ATTACHMENTS);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const f of bills) {
    try {
      created.push((await storeBillFile(cu, f, { source: 'Email', emailFrom: from, emailSubject: subject })).name);
    } catch (e) {
      if (!(e instanceof BillFileError)) throw e;
      skipped.push(e.message);
    }
  }
  if (created.length) {
    const origin = new URL(req.url).origin;
    after(() => kickBillQueue(orgId, process.env.APP_URL?.replace(/\/+$/, '') || origin));
  }
  // Always 200 for a well-formed email, so the email service doesn't keep retrying one with no bills.
  return NextResponse.json({ ok: true, documents: created, skipped, ignored: files.length - bills.length });
}
