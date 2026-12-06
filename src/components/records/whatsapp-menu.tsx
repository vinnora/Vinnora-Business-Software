import { ChevronDown, MessageCircle } from 'lucide-react';
import type { WhatsAppTarget } from '@/lib/crm/whatsapp-templates';

/** "WhatsApp" button with ready messages; each opens WhatsApp with the text filled in. */
export function WhatsAppMenu({ target }: { target: WhatsAppTarget }) {
  return (
    <details className="group relative">
      <summary className="btn-secondary cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <MessageCircle className="h-4 w-4 text-emerald-600" /> WhatsApp <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" />
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-64 overflow-hidden rounded-lg border border-line bg-white shadow-lg">
        <p className="border-b border-line px-3 py-2 text-xs text-muted">
          To {target.to || 'customer'} · +{target.number.replace(/^91(\d{5})(\d{5})$/, '91 $1 $2')}
        </p>
        <ul className="py-1">
          {target.templates.map((t) => (
            <li key={t.label}>
              <a href={t.href} target="_blank" rel="noopener noreferrer" className="block px-3 py-2 text-sm hover:bg-gray-50">
                {t.label}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
