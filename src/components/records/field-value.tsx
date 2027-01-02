import Link from 'next/link';
import { Check, ExternalLink, MessageCircle, Minus } from 'lucide-react';
import { waNumber } from '@/lib/crm/whatsapp';
import { formatDateIN, formatDateTimeIN, formatINR, formatMoney, formatNumberIN } from '@/lib/india';

export interface DisplayField {
  apiName: string;
  type: string;
  settings: { /** The currency of the document the amount is on, when it is not rupees. */ currency?: string; scale?: number; returnType?: string; referenceTo?: string; values?: { value: string; label?: string; color?: string }[] };
}

/** Read-only display of one value, formatted for India. */
export function FieldValue({
  field,
  value,
  refName,
  appHref,
}: {
  field: DisplayField;
  value: unknown;
  refName?: string;
  /** Base path for Link fields, e.g. /app/crm */
  appHref?: string;
}) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) {
    return field.type === 'checkbox' ? <Minus className="h-4 w-4 text-gray-300" aria-label="No" /> : <span className="text-gray-300">—</span>;
  }
  const type = field.type === 'formula' || field.type === 'rollup' ? field.settings.returnType || 'text' : field.type;
  const scale = field.settings.scale;

  switch (type) {
    case 'currency':
      return <span className="tabular-nums">{field.settings.currency ? formatMoney(value, field.settings.currency) : formatINR(value, { decimals: scale ?? 2 })}</span>;
    case 'number':
      return <span className="tabular-nums">{formatNumberIN(value, scale ?? (Number.isInteger(Number(value)) ? 0 : 2))}</span>;
    case 'percent':
      return <span className="tabular-nums">{formatNumberIN(value, scale ?? 2)}%</span>;
    case 'checkbox':
      return value === true || value === 'true' ? <Check className="h-4 w-4 text-emerald-600" aria-label="Yes" /> : <Minus className="h-4 w-4 text-gray-300" aria-label="No" />;
    case 'date':
      return <span>{formatDateIN(value)}</span>;
    case 'datetime':
      return <span>{formatDateTimeIN(value)}</span>;
    case 'email':
      return (
        <a href={`mailto:${value}`} className="text-el hover:underline">
          {String(value)}
        </a>
      );
    case 'phone': {
      const digits = String(value).replace(/[^\d+]/g, '');
      const wa = waNumber(digits);
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          <a href={`tel:${digits}`} className="text-el hover:underline" title="Call">
            {String(value)}
          </a>
          {wa && (
            <a
              href={`https://wa.me/${wa}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
              title="Chat on WhatsApp"
            >
              <MessageCircle className="h-3 w-3" aria-hidden /> WhatsApp
            </a>
          )}
        </span>
      );
    }
    case 'url':
      return (
        <a href={String(value)} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 max-w-full items-center gap-1 text-el hover:underline">
          <span className="min-w-0 break-all">{String(value).replace(/^https?:\/\//, '')}</span>
          <ExternalLink className="h-3 w-3 shrink-0" />
        </a>
      );
    case 'picklist': {
      const pv = field.settings.values?.find((v) => v.value === value);
      return (
        <span className="inline-flex items-center gap-1.5">
          {pv?.color && <span className="h-2 w-2 rounded-full" style={{ background: pv.color }} />}
          {pv?.label || String(value)}
        </span>
      );
    }
    case 'multipicklist':
      return (
        <span className="flex flex-wrap gap-1">
          {(Array.isArray(value) ? value : String(value).split(';')).map((v) => (
            <span key={String(v)} className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">
              {String(v)}
            </span>
          ))}
        </span>
      );
    case 'lookup':
    case 'masterdetail': {
      const ref = field.settings.referenceTo;
      const label = refName || 'View record';
      if (!ref || ref === 'User' || !appHref) return <span>{label}</span>;
      return (
        <Link href={`${appHref}/${ref}/${value}`} className="text-el hover:underline">
          {label}
        </Link>
      );
    }
    case 'geolocation': {
      const g = value as { lat?: number; lng?: number };
      if (g?.lat === undefined) return <span className="text-gray-300">—</span>;
      return (
        <a
          href={`https://www.google.com/maps?q=${g.lat},${g.lng}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-el hover:underline"
        >
          {g.lat.toFixed(5)}, {g.lng!.toFixed(5)} <ExternalLink className="h-3 w-3" />
        </a>
      );
    }
    case 'longtext':
    case 'textarea':
    case 'richtext':
      return <span className="whitespace-pre-wrap">{String(value)}</span>;
    case 'gstin':
    case 'pan':
      return <span className="font-mono tracking-wide">{String(value)}</span>;
    default:
      return <span>{String(value)}</span>;
  }
}
