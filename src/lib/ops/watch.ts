/**
 * Looks at the service once a minute and sends an alert when a check fails twice in a row, once a day
 * while it lasts, and when it is well again. It runs inside the server, so it can't tell that the server
 * itself is down: an outside monitor on /api/health does that. Server-only.
 */
import { sendAlert } from './alert';
import { checkService, type Check } from './health';

const EVERY_MS = 60_000;
/** After a restart the scheduler gets its usual time before it counts as stopped. */
const SCHEDULER_GRACE_MS = 15 * 60_000;
const REMIND_MS = 24 * 3600_000;

export function watcher(startedAt: number, tell: (title: string, text: string) => Promise<unknown> = sendAlert) {
  const bad = new Map<string, { times: number; toldAt: number | null }>();
  return async function look(checks: Check[], now = Date.now()) {
    for (const c of checks) {
      // No channel to say it on: shown on the status page only.
      if (c.name === 'alerts') continue;
      const b = bad.get(c.name);
      if (c.ok) {
        bad.delete(c.name);
        if (b?.toldAt) await tell(`${c.label} is well again`, c.note);
        continue;
      }
      if (c.name === 'scheduler' && now - startedAt < SCHEDULER_GRACE_MS) continue;
      const times = (b?.times ?? 0) + 1;
      const due = times >= 2 && (!b?.toldAt || now - b.toldAt > REMIND_MS);
      bad.set(c.name, { times, toldAt: due ? now : (b?.toldAt ?? null) });
      if (due) await tell(`${c.label} needs attention`, c.note);
    }
  };
}

const g = globalThis as unknown as { __vinnoraWatch?: NodeJS.Timeout };

export function startWatching() {
  if (g.__vinnoraWatch) return;
  const look = watcher(Date.now());
  let busy = false;
  g.__vinnoraWatch = setInterval(async () => {
    if (busy) return;
    busy = true;
    await checkService().then((c) => look(c)).catch((e) => console.error('[watch]', e));
    busy = false;
  }, EVERY_MS);
  g.__vinnoraWatch.unref();
}
