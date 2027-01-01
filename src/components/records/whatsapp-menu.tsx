'use client';

import { useRef, useState } from 'react';
import { ChevronDown, MessageCircle } from 'lucide-react';
import type { WhatsAppTarget } from '@/lib/crm/whatsapp-templates';
import { Popover } from '@/components/ui/popover';

/** "WhatsApp" button with ready messages; each opens WhatsApp with the text filled in. */
export function WhatsAppMenu({ target }: { target: WhatsAppTarget }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className="btn-secondary" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="dialog">
        <MessageCircle className="h-4 w-4 text-emerald-600" /> WhatsApp <ChevronDown className={`h-3.5 w-3.5 transition phone:hidden ${open ? 'rotate-180' : ''}`} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} align="right" label="WhatsApp messages" className="w-64 max-w-[92vw]">
        <p className="border-b border-line px-3 py-2 text-xs text-muted">
          To {target.to || 'customer'} · +{target.number.replace(/^91(\d{5})(\d{5})$/, '91 $1 $2')}
        </p>
        <ul className="py-1">
          {target.templates.map((t) => (
            <li key={t.label}>
              <a href={t.href} target="_blank" rel="noopener noreferrer" className="block px-3 py-2 text-sm hover:bg-gray-50" onClick={() => setOpen(false)}>
                {t.label}
              </a>
            </li>
          ))}
        </ul>
      </Popover>
    </>
  );
}
