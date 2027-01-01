/** A user's signed-in browsers, for Profile → Sign-in & Security. Server-only. */
import { and, desc, eq, gt, or } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { userSessions } from '@/lib/db/schema';

const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X/, 'Mac'],
  [/Linux|CrOS/, 'Linux'],
];

/** "Chrome on Windows" from a browser's user agent. */
export function deviceName(ua: string): string {
  const first = (list: [RegExp, string][]) => list.find(([re]) => re.test(ua))?.[1];
  const system = first(SYSTEMS);
  return `${first(BROWSERS) ?? 'A browser'}${system ? ` on ${system}` : ''}`;
}

/** Newest use first. Sessions older than the workspace allows are over already. */
export async function devicesOf(userId: string, maxHours: number) {
  const since = new Date(Date.now() - maxHours * 3600_000);
  return (await getDb())
    .select({ id: userSessions.id, device: userSessions.device, ip: userSessions.ip, createdAt: userSessions.createdAt, lastSeenAt: userSessions.lastSeenAt })
    .from(userSessions)
    .where(and(or(eq(userSessions.userId, userId), eq(userSessions.liveUserId, userId)), gt(userSessions.createdAt, since)))
    .orderBy(desc(userSessions.lastSeenAt));
}
