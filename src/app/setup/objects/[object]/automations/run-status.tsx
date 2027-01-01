const STYLES: Record<string, [string, string]> = {
  success: ['Done', 'bg-emerald-50 text-emerald-700'],
  partial: ['Partly done', 'bg-amber-50 text-amber-700'],
  failed: ['Failed', 'bg-red-50 text-red-700'],
  sending: ['Sending', 'bg-sky-50 text-sky-700'],
  skipped: ['Skipped', 'bg-gray-100 text-gray-600'],
  done: ['Done', 'bg-emerald-50 text-emerald-700'],
};

export function RunStatus({ status }: { status: string }) {
  const [label, cls] = STYLES[status] ?? [status, 'bg-gray-100 text-gray-600'];
  return <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span>;
}
