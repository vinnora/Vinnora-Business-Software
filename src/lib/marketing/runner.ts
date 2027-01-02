/**
 * The marketing runner: sends queued messages in batches, launches scheduled campaigns, picks A/B
 * winners, moves people through journeys, refreshes social streams and tells owners about messages
 * that failed. It runs at most once a minute per workspace, after a page of the app is served, and
 * from /api/cron/marketing for workspaces nobody has open. Suspended and unpaid workspaces and sandboxes
 * are left alone. Server-only.
 */
import { adminContext, str } from '@/lib/finance/system';
import { reportError } from '@/lib/ops/report';
import { runsByItself } from '@/lib/ops/usage';
import { mkt, patchMarketing } from './common';

const running = new Set<string>();
const lastRun = new Map<string, number>();

export async function runMarketingIfDue(orgId: string, origin: string, force = false) {
  const now = Date.now();
  if (running.has(orgId) || (!force && now - (lastRun.get(orgId) ?? 0) < 60_000)) return null;
  running.add(orgId);
  lastRun.set(orgId, now);
  try {
    const admin = await adminContext(orgId);
    if (!admin) return null;
    const m = mkt(admin.org.settings);
    // Another server may have run it this minute.
    if (!force && m.lastRunAt && now - Date.parse(m.lastRunAt) < 55_000) return null;
    if (!(await runsByItself(orgId))) return null;
    const base = process.env.APP_URL?.replace(/\/+$/, '') || origin || str(m.origin);
    await patchMarketing(orgId, (s) => ({ ...s, lastRunAt: new Date(now).toISOString(), ...(origin && /^https?:\/\//.test(origin) ? { origin } : {}) }));
    const log: string[] = [];
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        const r = await fn();
        if (Array.isArray(r) ? r.length : r) log.push(`${name}: ${Array.isArray(r) ? r.join('; ') : String(r)}`);
      } catch (e) {
        reportError('marketing', e, name, { org: orgId });
      }
    };
    const { dueCampaigns, processQueue } = await import('./mailing');
    await step('scheduled', () => dueCampaigns(orgId));
    await step('sent', () => processQueue(orgId, base));
    await step('journeys', async () => (await import('./journeys')).runJourneys(orgId, base));
    await step('social', async () => (await import('./social')).socialTick(admin, base));
    await step('undelivered', async () => (await import('./stats')).notifyUndelivered(orgId));
    return log;
  } finally {
    running.delete(orgId);
  }
}
