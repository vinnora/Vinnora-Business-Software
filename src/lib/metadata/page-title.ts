import type { Metadata } from 'next';
import { requireUser } from '@/lib/auth/current';
import { describeObject } from '@/lib/metadata/describe';

/** A page title from an object's labels, e.g. "New Customer" or "Fields · Customer" (the root layout adds "· Vinnora"). */
export async function objectTitle(params: Promise<{ object: string }>, title: (o: { label: string; pluralLabel: string }) => string, fallback = 'Records'): Promise<Metadata> {
  const { object } = await params;
  const cu = await requireUser();
  const obj = await describeObject(cu.org.id, object);
  return { title: obj ? title(obj) : fallback };
}
