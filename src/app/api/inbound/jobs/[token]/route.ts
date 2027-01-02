/**
 * Applications by email. Point an inbound email service at this address (shown on Settings → People)
 * and publish the email alias it receives, e.g. jobs@yourcompany.in. The job is picked from the
 * subject: the first published job whose title is in it (else the only published job). The sender
 * becomes an applicant with source Email, the first PDF, Word or image attached as their resume, and
 * they get an automatic reply. Formats accepted: see lib/finance/capture/inbound-email.ts.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { sendEmail } from '@/lib/automation/senders';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { readInboundEmail, senderAddress } from '@/lib/finance/capture/inbound-email';
import { adminContext } from '@/lib/finance/system';
import { apply, publishedJobs } from '@/lib/hr/recruit';
import { publicLimit } from '@/lib/ops/rate-limit';

const RESUME = /\.(pdf|docx?|jpe?g|png)$/i;

export async function POST(req: NextRequest, ctx: RouteContext<'/api/inbound/jobs/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token, 'jobs');
  const admin = orgId ? await adminContext(orgId) : null;
  if (!admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const mail = await readInboundEmail(req);
  if (!mail) return NextResponse.json({ error: 'Could not read the email' }, { status: 400 });
  const address = senderAddress(mail.from);
  if (!address.includes('@')) return NextResponse.json({ ok: true, ignored: 'no sender' });
  // Answered as if all went well, or the mail service would deliver it again.
  if (await publicLimit('apply-email', admin.org.id, { address, ip: null })) return NextResponse.json({ ok: true, ignored: 'too many' });
  const jobs = await publishedJobs(admin.org.id);
  const subject = mail.subject.toLowerCase();
  const job = jobs.find((j) => subject.includes(j.name.toLowerCase())) ?? (jobs.length === 1 ? jobs[0] : null);
  // A name from "Priya Sharma <priya@…>", else the address.
  const name = (/^\s*"?([^"<]+?)"?\s*</.exec(mail.from)?.[1] ?? address.split('@')[0]).trim();
  if (!job) {
    await sendEmail({ org: admin.org.id, fromName: admin.org.name, to: [address], subject: `Re: ${mail.subject || 'Your application'}`, text: `Hello ${name},\n\nThank you for writing to ${admin.org.name}. We couldn’t tell which job you are applying for: please reply with the job title in the subject${jobs.length ? `. Open positions: ${jobs.map((j) => j.name).join(', ')}` : ''}.\n\n${admin.org.name}` });
    return NextResponse.json({ ok: true, ignored: 'no matching job' });
  }
  const f = mail.files.find((x) => RESUME.test(x.name));
  const r = await apply(admin, job.id, { name, email: address, answers: {}, resume: f ? { name: f.name, type: f.type || 'application/octet-stream', bytes: f.bytes } : null }, 'Email');
  if (r.ok) await sendEmail({ org: admin.org.id, fromName: admin.org.name, to: [address], subject: `We received your application: ${job.name}`, text: `Hello ${name},\n\nThank you for applying for ${job.name} at ${admin.org.name}. Our team will review your application and get back to you.\n\n${admin.org.name}` });
  return NextResponse.json({ ok: r.ok, ...(r.ok ? { applicant: r.id } : { error: r.error }) });
}
