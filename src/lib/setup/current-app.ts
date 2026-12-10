/**
 * The app whose settings Settings shows: the app the user is working in (the last one opened, or the
 * one the Settings link named), else their first app. Settings never mix apps: another app's settings
 * are reached by switching to that app. Server-only.
 */
import { cache } from 'react';
import { cookies } from 'next/headers';
import { isStdApp, SETUP_APP_COOKIE } from '@/lib/app-scope';
import { canOpenApp, type CurrentUser } from '@/lib/auth/current';
import { listApps } from '@/lib/metadata/queries';

type CU = NonNullable<CurrentUser>;

async function load(cu: CU) {
  const apps = (await listApps(cu.org.id)).filter((a) => canOpenApp(cu, a.apiName));
  const saved = (await cookies()).get(SETUP_APP_COOKIE)?.value;
  return apps.find((a) => a.apiName === saved) ?? apps.find((a) => isStdApp(a.apiName)) ?? apps[0] ?? null;
}

const cached = cache((cu: CU) => load(cu));

export async function currentSetupApp(cu: CU) {
  return cached(cu);
}
