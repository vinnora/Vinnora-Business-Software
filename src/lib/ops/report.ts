/**
 * What goes wrong on the server: one line of JSON in the log, a row under Settings → Service Status (the
 * same problem is one row with a count) and an alert the first time. Personal data is taken out first.
 * Server-only.
 */
import { createHash } from 'node:crypto';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { getDb, outsideTransaction } from '@/lib/db';
import { serviceErrors } from '@/lib/db/schema';
import { sendAlert } from './alert';

/** CERT-In asks for logs of the last 180 days. */
const KEEP_DAYS = 180;
const ALERT_AGAIN_HOURS = 6;
/** Mostly a file or message we can't read: worth a row, not a phone call. */
const QUIET = new Set(['bill capture', 'import', 'mcp']);

/** Takes out emails, phone and ID numbers, keys and links' secrets, and the values of a failed query. */
export function withoutPersonalData(s: string): string {
  return s
    .replace(/\s*\bparams:[\s\S]*$/, '')
    .replace(/[\w.+%-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z]\w{3}\b|\b[A-Z]{5}\d{4}[A-Z]\b/g, '[tax id]')
    .replace(/\b(?=[\w-]*\d)[\w-]{24,}\b/g, '[key]')
    .replace(/\+?\d(?:[ -]?\d){8,}/g, '[number]')
    .replace(/(:\/\/)[^/\s@]+@/g, '$1[login]@');
}

interface Told {
  message: string;
  stack: string;
  refusal: boolean;
}

/** The innermost cause says why: a failed query only says which query it was. */
function read(e: unknown): Told {
  let x = e as (Error & { status?: unknown }) | undefined;
  const refusal = typeof x?.status === 'number' && x.status < 500;
  while (x instanceof Error && x.cause instanceof Error) x = x.cause as typeof x;
  const message = withoutPersonalData(x instanceof Error ? x.message || x.name : typeof e === 'string' ? e : e === undefined ? '' : 'Unknown error').slice(0, 500);
  const stack = x instanceof Error ? (x.stack ?? '').split('\n').filter((l) => /^\s+at /.test(l)).slice(0, 12).map((l) => l.trim()).join('\n') : '';
  return { message, stack, refusal };
}

/**
 * Reports a failure. `area`: the part of the service ("billing", "finance daily"). `what`: what it was
 * doing. Returns at once; never throws and never touches the transaction under way.
 */
export function reportError(area: string, e: unknown, what = '', o: { org?: string; quiet?: boolean } = {}): void {
  const { message, stack, refusal } = read(e);
  const doing = withoutPersonalData(what).slice(0, 200);
  if (process.env.NODE_ENV === 'production') console.error(JSON.stringify({ at: new Date().toISOString(), level: 'error', area, what: doing || undefined, workspace: o.org, message, stack }));
  else console.error(`[${area}]`, what, e);
  // Something a person may not do, or has to correct, is not the service breaking.
  const quiet = o.quiet || refusal || QUIET.has(area);
  void outsideTransaction(() => remember(area, doing, message, stack, o.org ?? null, quiet)).catch(() => (quiet ? undefined : tellWithoutDatabase(area, doing, message)));
}

async function remember(area: string, what: string, message: string, stack: string, orgId: string | null, quiet: boolean) {
  // The same problem with other numbers or names in it is still the same problem.
  const id = createHash('sha256').update(`${area}|${message.replace(/["'“‘].*?["'”’]/g, '…').replace(/\d+/g, '0')}`).digest('hex').slice(0, 32);
  const db = await getDb();
  const now = new Date();
  await db
    .insert(serviceErrors)
    .values({ id, area, what, message, stack, orgId })
    .onConflictDoUpdate({ target: serviceErrors.id, set: { what, message, stack, orgId, count: sql`${serviceErrors.count} + 1`, lastAt: now } });
  if (quiet) return;
  // Only one server process gets the row back, so the alert goes out once.
  const due = or(isNull(serviceErrors.alertedAt), lt(serviceErrors.alertedAt, new Date(now.getTime() - ALERT_AGAIN_HOURS * 3600_000)));
  const [row] = await db.update(serviceErrors).set({ alertedAt: now }).where(and(eq(serviceErrors.id, id), due)).returning({ count: serviceErrors.count });
  if (row) await sendAlert(`${area} failed`, `${[what, message].filter(Boolean).join(': ')}\nSeen ${row.count} time${row.count === 1 ? '' : 's'}. Details: Settings → Service Status.`);
}

const told = new Map<string, number>();
async function tellWithoutDatabase(area: string, what: string, message: string) {
  if ((told.get(area) ?? 0) > Date.now() - ALERT_AGAIN_HOURS * 3600_000) return;
  told.set(area, Date.now());
  await sendAlert(`${area} failed`, `${[what, message].filter(Boolean).join(': ')}\nIt could not be written to the database either.`);
}

export async function forgetOldErrors() {
  const db = await getDb();
  await db.delete(serviceErrors).where(lt(serviceErrors.lastAt, sql`now() - ${`${KEEP_DAYS} days`}::interval`));
}
