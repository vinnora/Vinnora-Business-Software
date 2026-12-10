/**
 * Enrichment from an email address: the company domain gives the website, a company name and the
 * site's own title, description and LinkedIn link. Only public hosts are fetched (no IP addresses,
 * nothing that resolves to a private network), with a short timeout and one redirect. Server-only.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Mail services people use personally: their domain says nothing about the company. */
const PERSONAL = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.in',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'rediffmail.com',
  'protonmail.com',
  'proton.me',
  'zoho.com',
  'zohomail.in',
  'yandex.com',
  'gmx.com',
  'mail.com',
]);

const HOST_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function privateAddress(ip: string) {
  if (ip.includes(':')) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function publicHost(host: string) {
  if (!HOST_RE.test(host) || isIP(host)) return false;
  try {
    const addrs = await lookup(host, { all: true });
    return addrs.length > 0 && addrs.every((a) => !privateAddress(a.address));
  } catch {
    return false;
  }
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

async function fetchPage(url: string, hops = 1): Promise<string | null> {
  const u = new URL(url);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!(await publicHost(u.hostname))) return null;
  const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(5000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CRM enrichment)', Accept: 'text/html' } });
  if (res.status >= 300 && res.status < 400 && hops > 0) {
    const loc = res.headers.get('location');
    return loc ? fetchPage(new URL(loc, u).toString(), hops - 1) : null;
  }
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html')) return null;
  // The head is enough; stop after 200 KB.
  const reader = res.body?.getReader();
  if (!reader) return null;
  let html = '';
  const dec = new TextDecoder();
  while (html.length < 200_000) {
    const { done, value } = await reader.read();
    if (done) break;
    html += dec.decode(value, { stream: true });
  }
  void reader.cancel().catch(() => {});
  return html;
}

export interface Enrichment {
  domain: string;
  website: string;
  company: string;
  title?: string;
  description?: string;
  linkedin?: string;
}

/** Null for blank or personal email addresses. The website details are best-effort. */
export async function enrichFromEmail(email: string): Promise<Enrichment | null> {
  const domain = email.split('@')[1]?.trim().toLowerCase();
  if (!domain || PERSONAL.has(domain) || !HOST_RE.test(domain)) return null;
  const label = domain.split('.').slice(0, -1).filter((p) => !['co', 'com', 'net', 'org', 'in', 'www'].includes(p)).pop() ?? domain;
  const out: Enrichment = { domain, website: `https://${domain}`, company: label.charAt(0).toUpperCase() + label.slice(1) };
  try {
    const html = (await fetchPage(`https://${domain}/`)) ?? (await fetchPage(`https://www.${domain}/`));
    if (html) {
      const meta = (name: string) => new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']{1,500})["']`, 'i').exec(html)?.[1];
      const title = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1];
      const site = meta('og:site_name');
      if (site) out.company = decode(site).slice(0, 120);
      if (title) out.title = decode(title).slice(0, 200);
      const desc = meta('description') ?? meta('og:description');
      if (desc) out.description = decode(desc).slice(0, 500);
      const li = /https:\/\/(?:www\.)?linkedin\.com\/company\/[A-Za-z0-9_-]+/i.exec(html)?.[0];
      if (li) out.linkedin = li;
    }
  } catch {
    // The website is optional: the domain alone still gives the company and website.
  }
  return out;
}
