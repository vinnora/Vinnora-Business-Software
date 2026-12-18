/** Data the object Templates and Page Layouts settings pages share. Server-only. */
import { subscribedApps } from '@/lib/pricing';
import { canOpenApp, type CurrentUser } from '@/lib/auth/current';
import { homeAppFor, objectInApp } from '@/lib/app-scope';
import type { orgs } from '@/lib/db/schema';
import { STATES } from '@/lib/india';
import type { ObjectDef } from '@/lib/metadata/describe';
import { listApps } from '@/lib/metadata/queries';
import type { CompanyDetails } from '@/components/templates/doc-preview';

type CU = NonNullable<CurrentUser>;

/** The app to open an object's records in: the settings app when it shows the object, else its home app. */
export async function recordApp(cu: CU, obj: ObjectDef, preferred: string | null): Promise<string | null> {
  const apps = (await listApps(cu.org.id)).filter((a) => canOpenApp(cu, a.apiName));
  const pref = apps.find((a) => a.apiName === preferred);
  const plan = subscribedApps(cu.org.subscription);
  if (pref && objectInApp(pref, obj, plan)) return pref.apiName;
  return homeAppFor(apps, obj, plan)?.apiName ?? null;
}

export function companyDetails(org: typeof orgs.$inferSelect): CompanyDetails {
  const st = STATES.find((s) => s.code === org.stateCode);
  return {
    name: org.legalName || org.name,
    address: [org.address, [org.city, org.pincode].filter(Boolean).join(' - ')].filter(Boolean).join('\n'),
    gstin: org.gstin ?? '',
    state: st ? `${st.name} (Code ${st.code})` : '',
  };
}
