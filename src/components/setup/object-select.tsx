'use client';

import { useRouter } from 'next/navigation';

/** Object dropdown for Import / Export; choosing one opens it. */
export function ObjectSelect({ tab, objects, value }: { tab: string; objects: { apiName: string; label: string }[]; value: string }) {
  const router = useRouter();
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">Object</span>
      <select
        className="field-input !w-64"
        value={value}
        onChange={(e) => router.push(`/setup/import-export?${new URLSearchParams({ tab, object: e.target.value })}`)}
      >
        <option value="" disabled>
          Choose an object…
        </option>
        {objects.map((o) => (
          <option key={o.apiName} value={o.apiName}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}
