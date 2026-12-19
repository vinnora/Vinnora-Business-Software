import { STATUS_INFO, type SubscriberStatus } from '@/lib/platform/status';

export function StatusBadge({ status }: { status: SubscriberStatus }) {
  const s = STATUS_INFO[status];
  return (
    <span title={s.hint} className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.badge}`}>
      {s.label}
    </span>
  );
}
