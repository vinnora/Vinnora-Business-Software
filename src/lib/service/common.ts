/**
 * Shared pieces of the service features: settings, how typed hours are read and rounded, signed
 * links for customers (bookings, ratings), users' names and emails, and emails to the team.
 * Server-only.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { objects, orgs, records, users, type OrgSettings, type ServiceSettings } from '@/lib/db/schema';
import { isId, str, type CU, type RawRecord } from '@/lib/finance/system';
import { mToken, openMToken } from '@/lib/marketing/common';
import { reportError } from '@/lib/ops/report';

export type Values = Record<string, unknown>;
export type Result = { ok: true; message: string; id?: string; href?: string } | { ok: false; error: string };

export const svc = (s: OrgSettings | null | undefined): ServiceSettings => s?.service ?? {};
export const tsSettings = (s: OrgSettings | null | undefined) => svc(s).timesheet ?? {};

export async function patchService(orgId: string, patch: (m: ServiceSettings) => ServiceSettings) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ settings: orgs.settings }).from(orgs).where(eq(orgs.id, orgId)).for('update').limit(1);
    const s = row?.settings ?? {};
    await tx.update(orgs).set({ settings: { ...s, service: patch(svc(s)) } }).where(eq(orgs.id, orgId));
  });
}

/* ------------------------------------------------------------------ */
/* Hours                                                               */
/* ------------------------------------------------------------------ */

/**
 * Hours from what someone typed: 1.5, 1,5, 1:30, 1h30, 90m, 2h, ½ … With `unit` days, a plain
 * number is days (0.5 = half a day of `hoursPerDay`); "d" and "h" suffixes always win.
 */
export function parseHours(input: unknown, unit: 'hours' | 'days' = 'hours', hoursPerDay = 8): number | null {
  const s = str(input).toLowerCase().replace(',', '.').replace('½', '.5').replace(/\s+/g, '');
  if (!s) return null;
  let m = /^(\d+):(\d{1,2})$/.exec(s);
  if (m) return Number(m[1]) + Number(m[2]) / 60;
  m = /^(\d+(?:\.\d+)?)h(?:(\d{1,2})m?)?$/.exec(s);
  if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
  m = /^(\d+(?:\.\d+)?)m(?:in)?$/.exec(s);
  if (m) return Number(m[1]) / 60;
  m = /^(\d+(?:\.\d+)?)d$/.exec(s);
  if (m) return Number(m[1]) * hoursPerDay;
  m = /^\d*\.?\d+$/.exec(s);
  if (m) return unit === 'days' ? Number(s) * hoursPerDay : Number(s);
  return null;
}

/** Rounds to the nearest (or next) step of `minutes`; 0 leaves it. Two decimals at most. */
export function roundHours(h: number, minutes = 0, up = false) {
  if (!(h > 0)) return 0;
  if (minutes > 0) {
    const steps = (h * 60) / minutes;
    h = ((up ? Math.ceil(steps - 1e-9) : Math.round(steps)) * minutes) / 60;
  }
  return Math.round(h * 100) / 100;
}

/** 1.5 → "1:30". */
export const hhmm = (h: number) => {
  const mins = Math.round(Math.max(0, h) * 60);
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
};

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** Monday of the week of `day`. */
export const mondayOf = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, d === 0 ? -6 : 1 - d);
};
/** Today in the workspace's time zone (India by default). */
export const todayIn = (tz = 'Asia/Kolkata') => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const weekdayShort = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });

/* ------------------------------------------------------------------ */
/* Links for customers                                                 */
/* ------------------------------------------------------------------ */

/** A booking's own link (cancel, move): /book/manage/<token>. */
export const bookingToken = (id: string) => mToken('booking', id);
export const openBookingToken = (t: string) => openMToken('booking', t);
/** A rating link for a ticket, task or chat: /rate/<kind>.<token>. */
export type RateKind = 't' | 'k' | 'c';
export const RATE_OBJECT: Record<RateKind, string> = { t: 'Ticket', k: 'ProjectTask', c: 'ChatConversation' };
export const rateToken = (kind: RateKind, id: string) => `${kind}.${mToken(`rate-${kind}`, id)}`;
export function openRateToken(token: string): { kind: RateKind; id: string } | null {
  const m = /^([tkc])\.(.+)$/.exec(str(token));
  if (!m) return null;
  const kind = m[1] as RateKind;
  const id = openMToken(`rate-${kind}`, m[2]);
  return id ? { kind, id } : null;
}

/* ------------------------------------------------------------------ */
/* People                                                              */
/* ------------------------------------------------------------------ */

export async function usersById(orgId: string, ids: unknown[]): Promise<Map<string, { id: string; name: string; email: string }>> {
  const list = [...new Set(ids.filter(isId))];
  if (!list.length) return new Map();
  const db = await getDb();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(and(eq(users.orgId, orgId), eq(users.isActive, true), inArray(users.id, list)));
  return new Map(rows.map((u) => [u.id, { id: u.id, name: u.name ?? u.email, email: u.email }]));
}

export async function activeUsers(orgId: string) {
  const db = await getDb();
  return (await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(and(eq(users.orgId, orgId), eq(users.isActive, true)))).map((u) => ({ id: u.id, name: u.name ?? u.email, email: u.email }));
}

/** An email to users of the workspace (not the person who caused it, unless includeSelf). Failures are logged, not thrown. */
export async function emailUsers(cu: CU, userIds: unknown[], subject: string, text: string, o: { includeSelf?: boolean } = {}) {
  const to = [...(await usersById(cu.org.id, userIds.filter((u) => o.includeSelf || u !== cu.user.id))).values()].map((u) => u.email).filter(Boolean);
  if (!to.length) return;
  const { sendOrQueue } = await import('@/lib/automation/outbox');
  const r = await sendOrQueue(cu.org.id, { kind: 'email', payload: { fromName: cu.org.name, to, subject, text } });
  if (r.status === 'failed') reportError('service email', r.message, '', { org: cu.org.id });
}

/** {{name}} style placeholders. */
export const fillVars = (text: string, vars: Record<string, string>) => text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (all, k: string) => vars[k.toLowerCase()] ?? all);

export const appOrigin = () => process.env.APP_URL?.replace(/\/+$/, '') || '';

/** A record of any workspace by its id (signed customer links carry only the id). */
export async function recordAnyOrg(api: string, id: string): Promise<{ orgId: string; rec: RawRecord } | null> {
  if (!isId(id)) return null;
  const db = await getDb();
  const rows = await db
    .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data, orgId: records.orgId })
    .from(records)
    .innerJoin(objects, eq(objects.id, records.objectId))
    .where(and(eq(objects.apiName, api), eq(records.id, id), eq(records.isDeleted, false)))
    .limit(1);
  const r = rows[0];
  return r ? { orgId: r.orgId, rec: { id: r.id, name: r.name, ownerId: r.ownerId, data: (r.data ?? {}) as Record<string, unknown> } } : null;
}
