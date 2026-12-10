/**
 * Email design: building blocks, ten themes, and the HTML they make. The HTML is table-based with
 * inline styles, 600 px wide, and stacks columns on phones, so it reads well in Gmail, Outlook and on
 * mobiles. Client-safe: the designer previews with the same code that sends.
 */

export type Align = 'left' | 'center' | 'right';
export type Block =
  | { type: 'heading'; text: string; size?: 'xl' | 'lg' | 'md'; align?: Align }
  | { type: 'text'; text: string; align?: Align }
  | { type: 'image'; src: string; alt?: string; href?: string; width?: number }
  | { type: 'button'; label: string; href: string; align?: Align; colour?: string }
  | { type: 'columns'; left: string; right: string; leftImage?: string; rightImage?: string }
  | { type: 'offer'; title: string; price?: string; image?: string; href?: string; cta?: string }
  | { type: 'quote'; text: string; author?: string }
  | { type: 'social'; facebook?: string; instagram?: string; linkedin?: string; youtube?: string; x?: string; whatsapp?: string }
  | { type: 'divider' }
  | { type: 'spacer'; height?: number };
export type BlockType = Block['type'];

export const BLOCK_TYPES: { type: BlockType; label: string; make: () => Block }[] = [
  { type: 'heading', label: 'Heading', make: () => ({ type: 'heading', text: 'A heading', size: 'lg', align: 'left' }) },
  { type: 'text', label: 'Text', make: () => ({ type: 'text', text: 'Hello {{first_name}},\n\nWrite your message here. **Bold** and [links](https://example.com) work.' }) },
  { type: 'image', label: 'Picture', make: () => ({ type: 'image', src: '', alt: '', width: 100 }) },
  { type: 'button', label: 'Button', make: () => ({ type: 'button', label: 'Shop now', href: 'https://', align: 'center' }) },
  { type: 'columns', label: 'Two columns', make: () => ({ type: 'columns', left: 'Left column text', right: 'Right column text' }) },
  { type: 'offer', label: 'Offer / product', make: () => ({ type: 'offer', title: 'Product name', price: '₹999', image: '', href: 'https://', cta: 'Buy now' }) },
  { type: 'quote', label: 'Testimonial', make: () => ({ type: 'quote', text: 'They were wonderful to work with.', author: 'A happy customer' }) },
  { type: 'social', label: 'Social links', make: () => ({ type: 'social', facebook: '', instagram: '', linkedin: '' }) },
  { type: 'divider', label: 'Divider', make: () => ({ type: 'divider' }) },
  { type: 'spacer', label: 'Space', make: () => ({ type: 'spacer', height: 24 }) },
];

export interface Theme {
  name: string;
  page: string;
  card: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
  font: string;
  blocks: Block[];
}

const SANS = "Helvetica, Arial, 'Segoe UI', sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";

export const THEMES: Theme[] = [
  {
    name: 'Clean',
    page: '#f4f4f5',
    card: '#ffffff',
    text: '#1f2937',
    muted: '#6b7280',
    accent: '#2563eb',
    accentText: '#ffffff',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'Hello {{first_name}}', size: 'lg' },
      { type: 'text', text: 'A short, friendly message to your customers.' },
      { type: 'button', label: 'Find out more', href: 'https://', align: 'left' },
    ],
  },
  {
    name: 'Announcement',
    page: '#eef2ff',
    card: '#ffffff',
    text: '#111827',
    muted: '#6b7280',
    accent: '#4f46e5',
    accentText: '#ffffff',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'Big news from us', size: 'xl', align: 'center' },
      { type: 'image', src: '', alt: 'Announcement', width: 100 },
      { type: 'text', text: 'Tell your customers what changed and why it matters to them.', align: 'center' },
      { type: 'button', label: 'Read the announcement', href: 'https://', align: 'center' },
    ],
  },
  {
    name: 'Newsletter',
    page: '#f8fafc',
    card: '#ffffff',
    text: '#0f172a',
    muted: '#64748b',
    accent: '#0f766e',
    accentText: '#ffffff',
    font: SERIF,
    blocks: [
      { type: 'heading', text: 'This month at our company', size: 'lg' },
      { type: 'text', text: 'Hello {{first_name}}, here is what happened this month.' },
      { type: 'divider' },
      { type: 'columns', left: '**Story one**\nA short summary of the first story.', right: '**Story two**\nA short summary of the second story.' },
      { type: 'divider' },
      { type: 'social', facebook: '', instagram: '', linkedin: '' },
    ],
  },
  {
    name: 'Offer',
    page: '#fff7ed',
    card: '#ffffff',
    text: '#1c1917',
    muted: '#78716c',
    accent: '#ea580c',
    accentText: '#ffffff',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'Flat 20% off this week', size: 'xl', align: 'center' },
      { type: 'offer', title: 'Our best seller', price: '₹1,999', image: '', href: 'https://', cta: 'Grab the offer' },
      { type: 'text', text: 'Use code **SAVE20** at checkout. Valid till Sunday.', align: 'center' },
    ],
  },
  {
    name: 'Event',
    page: '#ecfeff',
    card: '#ffffff',
    text: '#083344',
    muted: '#475569',
    accent: '#0891b2',
    accentText: '#ffffff',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'You are invited', size: 'xl', align: 'center' },
      { type: 'text', text: '**Date:** Saturday, 10 am\n**Venue:** Our showroom', align: 'center' },
      { type: 'button', label: 'Reserve my seat', href: 'https://', align: 'center' },
    ],
  },
  {
    name: 'Festive',
    page: '#fef3c7',
    card: '#fffbeb',
    text: '#451a03',
    muted: '#92400e',
    accent: '#b45309',
    accentText: '#ffffff',
    font: SERIF,
    blocks: [
      { type: 'heading', text: 'Warm wishes this festive season', size: 'xl', align: 'center' },
      { type: 'image', src: '', alt: 'Festive greetings', width: 100 },
      { type: 'text', text: 'Dear {{first_name}}, thank you for being with us this year.', align: 'center' },
      { type: 'button', label: 'See our festive offers', href: 'https://', align: 'center' },
    ],
  },
  {
    name: 'Product Launch',
    page: '#111827',
    card: '#1f2937',
    text: '#f9fafb',
    muted: '#9ca3af',
    accent: '#22c55e',
    accentText: '#052e16',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'Meet the new product', size: 'xl', align: 'center' },
      { type: 'image', src: '', alt: 'New product', width: 100 },
      { type: 'columns', left: '**Faster**\nWhat makes it faster.', right: '**Better**\nWhat makes it better.' },
      { type: 'button', label: 'Pre-order now', href: 'https://', align: 'center' },
    ],
  },
  {
    name: 'Welcome',
    page: '#f0fdf4',
    card: '#ffffff',
    text: '#14532d',
    muted: '#4b5563',
    accent: '#16a34a',
    accentText: '#ffffff',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'Welcome, {{first_name}}!', size: 'xl' },
      { type: 'text', text: 'We are glad you are here. Here is how to get started.' },
      { type: 'button', label: 'Get started', href: 'https://', align: 'left' },
      { type: 'quote', text: 'The best decision we made this year.', author: 'One of our customers' },
    ],
  },
  {
    name: 'Minimal',
    page: '#ffffff',
    card: '#ffffff',
    text: '#111111',
    muted: '#666666',
    accent: '#111111',
    accentText: '#ffffff',
    font: SERIF,
    blocks: [{ type: 'text', text: 'Hello {{first_name}},\n\nA short personal note.\n\nRegards,\nThe team' }],
  },
  {
    name: 'Bold',
    page: '#fdf2f8',
    card: '#ffffff',
    text: '#500724',
    muted: '#6b7280',
    accent: '#db2777',
    accentText: '#ffffff',
    font: SANS,
    blocks: [
      { type: 'heading', text: 'Do not miss this', size: 'xl', align: 'center' },
      { type: 'text', text: 'One clear message, one clear action.', align: 'center' },
      { type: 'button', label: 'Yes, show me', href: 'https://', align: 'center' },
    ],
  },
];

export const themeOf = (name: unknown) => THEMES.find((t) => t.name === name) ?? THEMES[0];

export function parseBlocks(raw: unknown): Block[] {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    return Array.isArray(v) ? (v.filter((b) => b && typeof b === 'object' && BLOCK_TYPES.some((t) => t.type === (b as Block).type)) as Block[]).slice(0, 80) : [];
  } catch {
    return [];
  }
}

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const safeUrl = (u: unknown) => {
  const s = String(u ?? '').trim();
  return /^(https?:|mailto:|tel:)/i.test(s) || /^\{\{[a-z_]+\}\}$/i.test(s) ? s : '';
};

/** Plain text with **bold**, [text](link) and line breaks, made safe for HTML. */
export function richText(s: string, accent: string) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, u: string) => {
      const href = safeUrl(u.replace(/&amp;/g, '&'));
      return href ? `<a href="${esc(href)}" style="color:${accent}">${t}</a>` : t;
    })
    .replace(/\n/g, '<br>');
}

const SOCIAL: [keyof Extract<Block, { type: 'social' }>, string][] = [
  ['facebook', 'Facebook'],
  ['instagram', 'Instagram'],
  ['linkedin', 'LinkedIn'],
  ['youtube', 'YouTube'],
  ['x', 'X'],
  ['whatsapp', 'WhatsApp'],
];

function button(t: Theme, label: string, href: string, align: Align = 'center', colour?: string) {
  const u = safeUrl(href);
  const bg = /^#[0-9a-f]{3,8}$/i.test(colour ?? '') ? colour! : t.accent;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="${align}" style="margin:8px 0"><tr><td style="border-radius:6px;background:${bg}"><a href="${esc(u || '#')}" style="display:inline-block;padding:12px 22px;font-family:${t.font};font-size:15px;font-weight:bold;color:${t.accentText};text-decoration:none;border-radius:6px">${esc(label)}</a></td></tr></table>`;
}

function blockHtml(b: Block, t: Theme): string {
  const cell = (inner: string, pad = '8px 32px') => `<tr><td style="padding:${pad};font-family:${t.font};color:${t.text};font-size:15px;line-height:1.6">${inner}</td></tr>`;
  switch (b.type) {
    case 'heading': {
      const size = b.size === 'xl' ? 28 : b.size === 'md' ? 18 : 22;
      return cell(`<h1 style="margin:0;font-size:${size}px;line-height:1.25;text-align:${b.align ?? 'left'};color:${t.text};font-family:${t.font}">${richText(b.text, t.accent)}</h1>`, '16px 32px 4px');
    }
    case 'text':
      return cell(`<div style="text-align:${b.align ?? 'left'}">${richText(b.text, t.accent)}</div>`);
    case 'image': {
      const src = safeUrl(b.src);
      if (!src) return cell(`<div style="padding:40px;text-align:center;background:${t.page};color:${t.muted};border-radius:6px">Picture: add its link in the designer</div>`);
      const w = Math.max(20, Math.min(100, Number(b.width) || 100));
      const img = `<img src="${esc(src)}" alt="${esc(b.alt)}" width="${Math.round(5.36 * w)}" style="display:block;width:${w}%;max-width:100%;height:auto;border:0;margin:0 auto;border-radius:6px">`;
      const href = safeUrl(b.href);
      return cell(href ? `<a href="${esc(href)}">${img}</a>` : img);
    }
    case 'button':
      return cell(button(t, b.label, b.href, b.align, b.colour));
    case 'columns': {
      const col = (text: string, img?: string) =>
        `<td class="vn-col" width="50%" valign="top" style="padding:0 8px;font-family:${t.font};color:${t.text};font-size:15px;line-height:1.6">${safeUrl(img) ? `<img src="${esc(safeUrl(img))}" alt="" width="252" style="display:block;width:100%;height:auto;border:0;border-radius:6px;margin-bottom:8px">` : ''}${richText(text, t.accent)}</td>`;
      return `<tr><td style="padding:8px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${col(b.left, b.leftImage)}${col(b.right, b.rightImage)}</tr></table></td></tr>`;
    }
    case 'offer': {
      const img = safeUrl(b.image) ? `<img src="${esc(safeUrl(b.image))}" alt="${esc(b.title)}" width="536" style="display:block;width:100%;height:auto;border:0;border-radius:6px 6px 0 0">` : '';
      return cell(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid ${t.muted}33;border-radius:8px"><tr><td>${img}</td></tr><tr><td style="padding:16px;text-align:center;font-family:${t.font}"><div style="font-size:18px;font-weight:bold;color:${t.text}">${esc(b.title)}</div>${b.price ? `<div style="font-size:22px;color:${t.accent};margin:6px 0">${esc(b.price)}</div>` : ''}${b.href ? button(t, b.cta || 'Buy now', b.href) : ''}</td></tr></table>`,
      );
    }
    case 'quote':
      return cell(`<blockquote style="margin:0;padding:12px 16px;border-left:4px solid ${t.accent};background:${t.page};font-style:italic">${richText(b.text, t.accent)}${b.author ? `<div style="margin-top:6px;font-style:normal;font-size:13px;color:${t.muted}">— ${esc(b.author)}</div>` : ''}</blockquote>`);
    case 'social': {
      const links = SOCIAL.filter(([k]) => safeUrl(b[k])).map(([k, l]) => `<a href="${esc(safeUrl(b[k]))}" style="color:${t.accent};text-decoration:none;margin:0 8px">${l}</a>`);
      return links.length ? cell(`<div style="text-align:center;font-size:14px">${links.join(' · ')}</div>`) : '';
    }
    case 'divider':
      return `<tr><td style="padding:8px 32px"><div style="border-top:1px solid ${t.muted}44;height:1px;line-height:1px">&nbsp;</div></td></tr>`;
    case 'spacer':
      return `<tr><td style="height:${Math.max(4, Math.min(120, Number(b.height) || 24))}px;line-height:1px">&nbsp;</td></tr>`;
  }
}

/** The whole email. Placeholders ({{first_name}}…) stay in, to be filled per person. */
export function renderEmail(blocks: Block[], themeName: unknown, o: { subject?: string; preview?: string; footer?: string; unsubscribeUrl?: string; viewUrl?: string } = {}) {
  const t = themeOf(themeName);
  const pre = o.preview ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(o.preview)}${'&#8204;&nbsp;'.repeat(60)}</div>` : '';
  const foot = [
    o.footer ? richText(o.footer, t.muted) : '',
    o.unsubscribeUrl ? `<a href="${esc(o.unsubscribeUrl)}" style="color:${t.muted}">Unsubscribe or change your preferences</a>` : '',
    o.viewUrl ? `<a href="${esc(o.viewUrl)}" style="color:${t.muted}">View in your browser</a>` : '',
  ]
    .filter(Boolean)
    .join('<br>');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(o.subject)}</title><style>@media only screen and (max-width:620px){.vn-card{width:100%!important;border-radius:0!important}.vn-col{display:block!important;width:100%!important;padding:0 0 12px!important}}a{color:${t.accent}}</style></head><body style="margin:0;padding:0;background:${t.page}">${pre}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${t.page}"><tr><td align="center" style="padding:24px 8px"><table role="presentation" class="vn-card" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:${t.card};border-radius:10px"><tr><td style="height:16px"></td></tr>${blocks.map((b) => blockHtml(b, t)).join('')}<tr><td style="height:20px"></td></tr></table>${foot ? `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="vn-card" style="width:600px;max-width:600px"><tr><td style="padding:16px 32px;font-family:${t.font};font-size:12px;line-height:1.6;color:${t.muted};text-align:center">${foot}</td></tr></table>` : ''}</td></tr></table></body></html>`;
}

/** Plain-text version for mail clients that don't show HTML. */
export function plainText(blocks: Block[]) {
  const strip = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)');
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'heading':
        case 'text':
          return strip(b.text);
        case 'button':
          return `${b.label}: ${b.href}`;
        case 'columns':
          return `${strip(b.left)}\n\n${strip(b.right)}`;
        case 'offer':
          return [b.title, b.price, b.href].filter(Boolean).join(' · ');
        case 'quote':
          return `"${strip(b.text)}"${b.author ? ` (${b.author})` : ''}`;
        case 'image':
          return b.alt ?? '';
        default:
          return '';
      }
    })
    .filter(Boolean)
    .join('\n\n');
}

/** SMS parts: 160 characters (153 when split) in plain GSM text; 70 (67) once any other character is used. */
export function smsParts(text: string) {
  const gsm = /^[A-Za-z0-9 @£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà\n\r^{}\\[~\]|€]*$/.test(text);
  const len = [...text].length + (gsm ? (text.match(/[\^{}\\[~\]|€]/g)?.length ?? 0) : 0);
  const single = gsm ? 160 : 70;
  const multi = gsm ? 153 : 67;
  const parts = len === 0 ? 0 : len <= single ? 1 : Math.ceil(len / multi);
  return { length: len, parts, unicode: !gsm, perPart: parts > 1 ? multi : single };
}
