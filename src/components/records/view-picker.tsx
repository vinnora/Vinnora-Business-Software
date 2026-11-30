'use client';

import { useRouter } from 'next/navigation';

/** List view switcher shown as the list's title. */
export function ViewPicker({ views, current, baseHref }: { views: { id: string; name: string }[]; current?: string; baseHref: string }) {
  const router = useRouter();
  return (
    <select
      aria-label="List view"
      value={current}
      onChange={(e) => router.push(`${baseHref}?view=${e.target.value}`)}
      className="-ml-1 max-w-[18rem] cursor-pointer truncate rounded-md bg-transparent px-1 text-lg font-semibold text-ink outline-none hover:bg-gray-100 focus:ring-2 focus:ring-el/20"
    >
      {views.map((v) => (
        <option key={v.id} value={v.id}>
          {v.name}
        </option>
      ))}
    </select>
  );
}
