/**
 * Email-in for expense receipts. Point an inbound email service at this address (shown on the Expense
 * Review page to admins) and give employees the email alias it receives. The sender is matched to an
 * employee by work or personal email; each PDF or photo attached becomes an expense of theirs, read by
 * AI. Emails from unknown senders are ignored. Formats accepted: see lib/finance/capture/inbound-email.ts.
 */
import { sql } from 'drizzle-orm';
import { after, NextResponse, type NextRequest } from 'next/server';
import { records } from '@/lib/db/schema';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { readInboundEmail, senderAddress } from '@/lib/finance/capture/inbound-email';
import { kickBillQueue } from '@/lib/finance/capture/process';
import { BillFileError, billType, storeBillFile } from '@/lib/finance/capture/store';
import { adminContext, isId, rawRecords } from '@/lib/finance/system';

const MAX_ATTACHMENTS = 20;

export async function POST(req: NextRequest, ctx: RouteContext<'/api/inbound/expenses/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token, 'expenses');
  if (!orgId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const admin = await adminContext(orgId);
  if (!admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const mail = await readInboundEmail(req);
  if (!mail) return NextResponse.json({ error: 'Could not read the email' }, { status: 400 });
  const address = senderAddress(mail.from);
  if (!address.includes('@')) return NextResponse.json({ ok: true, ignored: 'no sender' });
  const [employee] = await rawRecords(
    orgId,
    'Employee',
    sql`(lower(${records.data}->>'workEmail') = ${address} or lower(${records.data}->>'personalEmail') = ${address}) and coalesce(${records.data}->>'status', 'Active') not in ('Resigned', 'Terminated')`,
    1,
  );
  // Only receipts from people on the payroll; a 200 so the email service doesn't retry.
  if (!employee) return NextResponse.json({ ok: true, ignored: 'sender is not an employee' });

  const receipts = mail.files.filter((f) => billType(f.name, f.type)).slice(0, MAX_ATTACHMENTS);
  const created: string[] = [];
  const skipped: string[] = [];
  for (const f of receipts) {
    try {
      created.push(
        (
          await storeBillFile(admin, f, {
            source: 'Email',
            emailFrom: mail.from,
            emailSubject: mail.subject,
            kind: 'Expense Receipt',
            employee: employee.id,
            ownerId: isId(employee.data.user) ? employee.data.user : undefined,
          })
        ).name,
      );
    } catch (e) {
      if (!(e instanceof BillFileError)) throw e;
      skipped.push(e.message);
    }
  }
  if (created.length) {
    const origin = new URL(req.url).origin;
    after(() => kickBillQueue(orgId, process.env.APP_URL?.replace(/\/+$/, '') || origin));
  }
  return NextResponse.json({ ok: true, documents: created, skipped, ignored: mail.files.length - receipts.length });
}
