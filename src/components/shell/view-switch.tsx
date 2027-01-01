/**
 * "Overview | List" in the header of a summary page and of its record list, which share one tab
 * (PAGE_RECORDS). Not on phones, whose Menu lists both. Sits beside the page title so the page keeps its full height. Server component.
 */
import Link from 'next/link';
import { headers } from 'next/headers';
import { LayoutDashboard, List } from 'lucide-react';
import { requireUser } from '@/lib/auth/current';
import { viewPairs } from '@/lib/shell/view-pairs';

/** The switch for the current page, or nothing when the page isn't one of a pair. */
export async function ViewSwitch() {
  const path = ((await headers()).get('x-vinnora-path') ?? '').split('?')[0];
  const app = /^\/app\/([A-Za-z0-9_]+)\/[^/]+$/.exec(path)?.[1];
  if (!app) return null;
  const pair = (await viewPairs(await requireUser(), app)).find((p) => p.overview === path || p.list === path);
  if (!pair) return null;
  const onList = path === pair.list;
  const cls = (on: boolean) => `inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition ${on ? 'bg-white font-semibold text-el-dark shadow-sm' : 'text-gray-600 hover:text-ink'}`;
  return (
    <nav className="inline-flex phone:hidden shrink-0 rounded-lg border border-line bg-gray-100 p-0.5" aria-label="View">
      <Link href={pair.overview} className={cls(!onList)} aria-current={!onList ? 'page' : undefined}>
        <LayoutDashboard className="h-4 w-4" /> Overview
      </Link>
      <Link href={pair.list} className={cls(onList)} aria-current={onList ? 'page' : undefined}>
        <List className="h-4 w-4" /> {pair.listLabel}
      </Link>
    </nav>
  );
}
