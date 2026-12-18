/**
 * The summary pages that share a tab with their record list in an app (PAGE_RECORDS), for the user.
 * Used by the app's tab bar (one tab per pair) and by the Overview | List switch in page headers.
 * Server-only; cached per request.
 */
import { cache } from 'react';
import { objectInApp, pageInApp, PAGE_RECORDS } from '@/lib/app-scope';
import { subscribedApps } from '@/lib/pricing';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { getApp, listObjects } from '@/lib/metadata/queries';

export interface ViewPair {
  /** The summary page, e.g. /app/crm/helpdesk. */
  overview: string;
  /** The record list, e.g. /app/crm/Ticket. */
  list: string;
  /** The list's name, e.g. "Tickets". */
  listLabel: string;
}

/** Pages whose tab also needs another object (see the tab rules in app/[app]/layout.tsx). */
const PAGE_GATE: Record<string, string> = { social: 'SocialAccount', whatsapp: 'WhatsappAccount' };

export const viewPairs = cache(async (cu: NonNullable<CurrentUser>, appName: string): Promise<ViewPair[]> => {
  const app = await getApp(cu.org.id, appName);
  if (!app) return [];
  const objs = new Map((await listObjects(cu.org.id)).map((o) => [o.apiName, o]));
  const out: ViewPair[] = [];
  const plan = subscribedApps(cu.org.subscription);
  for (const key of app.navItems) {
    const o = PAGE_RECORDS[key] ? objs.get(PAGE_RECORDS[key]) : undefined;
    if (!o || !objectAccess(cu, o.apiName).read || !objectInApp(app, o, plan) || !pageInApp(app, key, plan)) continue;
    if (PAGE_GATE[key] && !objectAccess(cu, PAGE_GATE[key]).read) continue;
    out.push({ overview: `/app/${app.apiName}/${key}`, list: `/app/${app.apiName}/${o.apiName}`, listLabel: o.pluralLabel });
  }
  return out;
});
