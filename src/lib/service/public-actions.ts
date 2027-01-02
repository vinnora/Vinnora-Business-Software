'use server';

/**
 * What customers do without signing in: book a time on a booking page, cancel or move it from the
 * link in their email, rate a ticket, task or chat, and open or answer tickets on their portal.
 * The signed link (or the booking page's address) is the permission.
 */
import { revalidatePath } from 'next/cache';
import { openPortalToken } from '@/lib/crm/share-link';
import { RecordError, saveRecord } from '@/lib/data/records';
import { adminContext, isId, patchData, rawRecord, rawRecords, str } from '@/lib/finance/system';
import { publicLimit } from '@/lib/ops/rate-limit';
import { openBookingToken, openRateToken, recordAnyOrg } from './common';

export type PublicResult = { ok: true; message: string; href?: string } | { ok: false; error: string };

const clip = (v: unknown, n: number) => str(v).trim().slice(0, n);
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/* Booking --------------------------------------------------------------- */

export async function bookSlot(orgId: string, slug: string, input: { start?: string; name?: string; email?: string; mobile?: string; guests?: string; party?: number; timezone?: string; answers?: Record<string, string> }): Promise<PublicResult> {
  if (!isId(orgId) || !/^[a-z0-9-]{1,60}$/.test(str(slug))) return { ok: false, error: 'This booking page is not available' };
  const name = clip(input?.name, 120);
  const email = clip(input?.email, 200).toLowerCase();
  if (!name) return { ok: false, error: 'Enter your name' };
  if (!EMAIL.test(email)) return { ok: false, error: 'Enter a valid email' };
  if (!/^\d{4}-\d{2}-\d{2}T/.test(str(input?.start))) return { ok: false, error: 'Choose a time' };
  const answers = Object.fromEntries(Object.entries(input?.answers ?? {}).slice(0, 12).map(([k, v]) => [clip(k, 4), clip(v, 1000)]));
  // The guests get an email too: a few are enough, so the page can't be used to write to strangers.
  const guests = clip(input?.guests, 500).split(/[,;\s]+/).filter(Boolean).slice(0, 5).join(', ');
  const wait = await publicLimit('book', orgId, { address: email });
  if (wait) return { ok: false, error: wait };
  const { book } = await import('./appointments');
  try {
    const r = await book(orgId, slug, { start: str(input.start), name, email, mobile: clip(input?.mobile, 20), guests, party: Math.min(50, Math.max(1, Math.round(Number(input?.party) || 1))), timezone: clip(input?.timezone, 60), answers });
    if (!r.ok) return r;
    return { ok: true, message: r.message, href: r.token ? `/book/manage/${r.token}?done=1` : undefined };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors)[0] ?? e.message };
    throw e;
  }
}

async function booking(token: string) {
  const id = openBookingToken(str(token));
  return id ? await recordAnyOrg('Appointment', id) : null;
}

export async function cancelMyBooking(token: string, input?: { reason?: string }): Promise<PublicResult> {
  const b = await booking(token);
  if (!b) return { ok: false, error: 'This link is no longer valid' };
  const { cancelBooking } = await import('./appointments');
  const r = await cancelBooking(b.orgId, b.rec.id, clip(input?.reason, 300));
  revalidatePath(`/book/manage/${token}`);
  return r.ok ? { ok: true, message: r.message } : r;
}

export async function moveMyBooking(token: string, start: string): Promise<PublicResult> {
  const b = await booking(token);
  if (!b) return { ok: false, error: 'This link is no longer valid' };
  if (!/^\d{4}-\d{2}-\d{2}T/.test(str(start))) return { ok: false, error: 'Choose a time' };
  const wait = await publicLimit('book', b.orgId);
  if (wait) return { ok: false, error: wait };
  const { moveBooking } = await import('./appointments');
  const r = await moveBooking(b.orgId, b.rec.id, str(start));
  if (!r.ok) return r;
  return { ok: true, message: r.message, href: r.token ? `/book/manage/${r.token}?moved=1` : undefined };
}

/* Ratings --------------------------------------------------------------- */

const SCALE: Record<string, { field: string; values: string[] }> = {
  Ticket: { field: 'satisfaction', values: ['5 - Excellent', '4 - Good', '3 - Average', '2 - Poor', '1 - Very Poor'] },
  ProjectTask: { field: 'customerRating', values: ['5 - Excellent', '4 - Good', '3 - Average', '2 - Poor', '1 - Very Poor'] },
  ChatConversation: { field: 'rating', values: ['Excellent', 'Good', 'Okay', 'Poor'] },
};

export async function submitRating(token: string, input: { rating?: string; comment?: string }): Promise<PublicResult> {
  const t = openRateToken(str(token));
  const { RATE_OBJECT } = await import('./common');
  const object = t ? RATE_OBJECT[t.kind] : '';
  const hit = t ? await recordAnyOrg(object, t.id) : null;
  if (!t || !hit) return { ok: false, error: 'This link is no longer valid' };
  const scale = SCALE[object];
  const rating = str(input?.rating);
  if (!scale.values.includes(rating)) return { ok: false, error: 'Choose a rating' };
  const wait = await publicLimit('rate', hit.orgId);
  if (wait) return { ok: false, error: wait };
  await patchData(hit.orgId, hit.rec.id, { [scale.field]: rating, ratingComment: clip(input?.comment, 500) || null });
  // A poor rating goes to whoever owns the record.
  if (/Poor/.test(rating) && hit.rec.ownerId) {
    const admin = await adminContext(hit.orgId);
    if (admin) {
      const { emailUsers } = await import('./common');
      await emailUsers(admin, [hit.rec.ownerId], `Rated “${rating}”: ${hit.rec.name}`, `${hit.rec.name} ${str(hit.rec.data.subject)} was rated “${rating}”.${clip(input?.comment, 500) ? `\n\nComment: ${clip(input?.comment, 500)}` : ''}`, { includeSelf: true });
    }
  }
  revalidatePath(`/rate/${token}`);
  return { ok: true, message: 'Thank you for your feedback' };
}

/* Portal tickets -------------------------------------------------------- */

export async function portalNewTicket(token: string, input: { subject?: string; description?: string; priority?: string }): Promise<PublicResult> {
  const p = await openPortalToken(str(token));
  if (!p) return { ok: false, error: 'This link is no longer valid' };
  const subject = clip(input?.subject, 200);
  if (!subject) return { ok: false, error: 'Say what it is about' };
  const wait = await publicLimit('ticket', p.cu.org.id);
  if (wait) return { ok: false, error: wait };
  const admin = (await adminContext(p.cu.org.id)) ?? p.cu;
  const teams = (await rawRecords(p.cu.org.id, 'HelpdeskTeam', undefined, 50)).filter((t) => t.data.isActive !== false && t.data.portalTickets !== false);
  if (!teams.length && (await rawRecords(p.cu.org.id, 'HelpdeskTeam', undefined, 1)).length) return { ok: false, error: 'Tickets can’t be opened here; please contact us' };
  try {
    const { id } = await saveRecord(admin, 'Ticket', null, { subject, description: clip(input?.description, 5000), customer: p.customerId, channel: 'Portal', priority: ['Low', 'Medium', 'High'].includes(str(input?.priority)) ? str(input.priority) : 'Medium', team: teams[0]?.id, status: 'New' });
    // eslint-disable-next-line no-restricted-syntax -- The ticket just opened above.
    const t = await rawRecord(p.cu.org.id, 'Ticket', id);
    revalidatePath(`/portal/${token}`);
    return { ok: true, message: `Ticket ${t?.name ?? ''} opened: we’ll reply by email` };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors)[0] ?? e.message };
    throw e;
  }
}

export async function portalTicketReply(token: string, ticketId: string, input: { text?: string }): Promise<PublicResult> {
  const p = await openPortalToken(str(token));
  if (!p || !isId(ticketId)) return { ok: false, error: 'This link is no longer valid' };
  // eslint-disable-next-line no-restricted-syntax -- The customer’s own link: the ticket must be theirs.
  const t = await rawRecord(p.cu.org.id, 'Ticket', ticketId);
  if (!t || t.data.customer !== p.customerId) return { ok: false, error: 'Ticket not found' };
  const text = clip(input?.text, 5000);
  if (!text) return { ok: false, error: 'Write your message' };
  const wait = await publicLimit('ticket-reply', p.cu.org.id, { perIp: 20 });
  if (wait) return { ok: false, error: wait };
  const admin = (await adminContext(p.cu.org.id)) ?? p.cu;
  const { logOn } = await import('@/lib/sales/inbound');
  await logOn(admin, { object: 'Ticket', id: t.id }, { type: 'Email', subject: `Customer replied on the portal: ${t.name}`, notes: text });
  const reopen = ['Resolved', 'Waiting on Customer'].includes(str(t.data.status));
  if (reopen) await saveRecord(admin, 'Ticket', t.id, { status: 'In Progress' });
  if (t.ownerId) {
    const { emailUsers } = await import('./common');
    await emailUsers(admin, [t.ownerId], `Customer replied: ${t.name} ${str(t.data.subject)}`, `${p.customerName} wrote on the portal:\n\n${text}`, { includeSelf: true });
  }
  revalidatePath(`/portal/${token}`);
  return { ok: true, message: reopen ? 'Sent; the ticket is open again' : 'Sent' };
}
