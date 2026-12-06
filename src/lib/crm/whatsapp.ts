/** WhatsApp chat links with a ready message. Client-safe. */

/** Country code + digits for wa.me. Ten-digit numbers are taken as Indian mobiles. */
export function waNumber(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const d = raw.replace(/\D/g, '').replace(/^0+/, '');
  if (/^[6-9]\d{9}$/.test(d)) return `91${d}`;
  return /^\d{11,15}$/.test(d) ? d : null;
}

/** The number to message on a person: the WhatsApp number when it differs from the mobile. */
export function whatsappOf(values: Record<string, unknown>): string | null {
  if (values.whatsappSameAsMobile === false && values.whatsapp) return waNumber(values.whatsapp);
  return waNumber(values.mobile) ?? waNumber(values.whatsapp) ?? waNumber(values.phone);
}

export const waLink = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
