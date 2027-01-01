/** A record list on a phone: one card each, with what tells records apart. The table is for larger screens. */
import Link from 'next/link';
import { ChevronRight, Phone } from 'lucide-react';
import { FieldValue, type DisplayField } from './field-value';

export interface PhoneRow {
  id: string;
  values: Record<string, unknown>;
  refNames: Record<string, string>;
  /** The number the call button dials, if the user may see one. */
  call?: string;
}

const MONEY = (f: DisplayField) => f.type === 'currency' || f.settings.returnType === 'currency';
const SKIP = new Set(['name', 'mobile', 'phone', 'whatsapp', 'ownerId', 'updatedAt']);
/** Said without its label, a bare number or tick means nothing. */
const BARE = new Set(['number', 'percent', 'checkbox', 'multipicklist', 'longtext', 'textarea', 'richtext', 'encrypted']);
const has = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length);

export function PhoneList({ rows, fields, recordHref, emptyText }: { rows: PhoneRow[]; fields: DisplayField[]; recordHref: string; emptyText: React.ReactNode }) {
  const status = fields.find((f) => f.type === 'picklist' && /stage|status/i.test(f.apiName)) ?? fields.find((f) => f.type === 'picklist');
  const money = fields.find(MONEY);
  const rest = fields.filter((f) => f !== status && f !== money && !SKIP.has(f.apiName) && !BARE.has(f.settings.returnType ?? f.type));
  if (!rows.length) return <div className="card px-4 py-10 text-center text-sm text-muted desk:hidden">{emptyText}</div>;
  return (
    <ul className="card divide-y divide-line desk:hidden">
      {rows.map((r) => {
        const value = (f: DisplayField) => <FieldValue field={f} value={r.values[f.apiName]} refName={r.refNames[f.apiName]} />;
        return (
          <li key={r.id} className="relative flex items-center gap-3 px-4 py-3 active:bg-el-tint/40">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-3">
                <Link href={`${recordHref}/${r.id}`} className="min-w-0 flex-1 truncate font-medium text-ink after:absolute after:inset-0">
                  {String(r.values.name || '(no name)')}
                </Link>
                {money && has(r.values[money.apiName]) && <span className="shrink-0 text-sm font-medium">{value(money)}</span>}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                <span className="flex min-w-0 flex-1 gap-1.5 truncate">
                  {rest
                    .filter((f) => has(r.values[f.apiName]))
                    .slice(0, 2)
                    .map((f, i) => (
                      <span key={f.apiName} className="truncate">
                        {i > 0 && '· '}
                        {value(f)}
                      </span>
                    ))}
                </span>
                {status && has(r.values[status.apiName]) && <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-gray-700">{value(status)}</span>}
              </div>
            </div>
            {r.call ? (
              <a href={`tel:${r.call}`} className="relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-el-tint text-el" aria-label={`Call ${String(r.values.name || '')}`}>
                <Phone className="h-4 w-4" />
              </a>
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-gray-300" aria-hidden />
            )}
          </li>
        );
      })}
    </ul>
  );
}
