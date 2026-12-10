/**
 * Email-in for engineering change suggestions. Point an inbound email service at this address (shown
 * on the Manufacturing → Versions & changes page to admins) and give the team an alias for it. Each
 * email from a user of the workspace becomes a draft engineering change: the subject its title, the
 * text its description, attachments its files; a product named by SKU or name in the subject is
 * linked with its bill of materials. Emails from anyone else are ignored.
 */
import { and, eq, sql } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/lib/db';
import { records, users } from '@/lib/db/schema';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { readInboundEmail, senderAddress } from '@/lib/finance/capture/inbound-email';
import { adminContext, rawRecords, str } from '@/lib/finance/system';
import { bomFor } from '@/lib/manufacturing/engine';
import { suggestChange } from '@/lib/manufacturing/plm';
import { attachFiles } from '@/lib/sales/inbound';

export async function POST(req: NextRequest, ctx: RouteContext<'/api/inbound/changes/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token, 'changes');
  if (!orgId) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const admin = await adminContext(orgId);
  if (!admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const mail = await readInboundEmail(req);
  if (!mail) return NextResponse.json({ error: 'Could not read the email' }, { status: 400 });
  const address = senderAddress(mail.from);
  const db = await getDb();
  const [sender] = address.includes('@') ? await db.select({ id: users.id }).from(users).where(and(eq(users.orgId, orgId), sql`lower(${users.email}) = ${address}`)).limit(1) : [];
  // Only people of the workspace; a 200 so the email service doesn't retry.
  if (!sender) return NextResponse.json({ ok: true, ignored: 'sender is not a user' });

  const subject = mail.subject.trim() || 'Change suggested by email';
  const words = subject.toLowerCase();
  const [product] = (await rawRecords(orgId, 'Product', sql`length(coalesce(${records.data}->>'sku', '')) >= 3 or length(${records.name}) >= 4`, 5000)).filter((p) => (str(p.data.sku).length >= 3 && words.includes(str(p.data.sku).toLowerCase())) || words.includes(p.name.toLowerCase()));
  const bom = product ? await bomFor(orgId, product.id) : null;
  const r = await suggestChange(admin, { title: subject, description: mail.text.slice(0, 8000), source: 'Email', product: product?.id, bom: bom?.id, requestedBy: sender.id });
  if (!r.ok || !r.id) return NextResponse.json({ ok: false, error: r.ok ? 'not created' : r.error }, { status: 422 });
  const files = await attachFiles(admin, 'EngineeringChange', r.id, mail.files);
  return NextResponse.json({ ok: true, change: r.id, files });
}
