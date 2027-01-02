/**
 * Machine-readable data inside a bill, read before any AI so the exact values come from the source:
 *
 *   - GST e-invoice signed QR codes (seller GSTIN, invoice no. and date, total, IRN), found in photos
 *     and in images inside PDFs;
 *   - UPI payment QR codes (the vendor's UPI ID and amount);
 *   - invoice XML attached inside PDFs (Factur-X / ZUGFeRD and UBL e-invoices);
 *   - the PDF's own text layer, searched for GSTINs and IRNs.
 *
 * QR codes drawn as vector shapes (not images) and 1-D barcodes are not decoded here; the AI reads
 * the printed details instead. Server-only.
 */
import { inflateSync, constants as zc } from 'node:zlib';
import jsQR from 'jsqr';
import * as jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { reportError } from '@/lib/ops/report';
import type { BillRead } from './types';

export interface Embedded {
  /** What was found, e.g. "e-invoice QR code", "invoice XML". */
  sources: string[];
  /** Values to trust over anything read visually. */
  fields: Partial<BillRead>;
  upi?: { payee: string; name?: string; amount?: number };
  /** GSTINs printed in the PDF's text layer (seller and buyer, unordered). */
  gstins: string[];
  /** The PDF's text layer, when it has one (scanned PDFs don't). */
  text: string;
}

// No word boundary after: PDF text often runs a GSTIN into the next word.
const GSTIN_RE = /(?<![0-9A-Z])\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]/g;
export const GSTIN_ONE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IRN_RE = /\b[0-9a-f]{64}\b/;
const JWT_RE = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+/;
const MAX_PIXELS = 30_000_000;

export async function readEmbedded(bytes: Buffer, contentType: string): Promise<Embedded> {
  const out: Embedded = { sources: [], fields: {}, gstins: [], text: '' };
  const qrs: string[] = [];
  try {
    if (contentType === 'application/pdf') {
      const streams = pdfStreams(bytes);
      const texts: string[] = [];
      for (const st of streams) {
        if (/\/Subtype\s*\/Image/.test(st.dict)) {
          const img = pdfImage(st);
          if (img) qrs.push(...scanQr(img));
          continue;
        }
        const body = decodeStream(st);
        if (!body) continue;
        const s = body.toString('latin1');
        if (/<\?xml|<(\w+:)?(CrossIndustryInvoice|Invoice)\b/.test(s) && /CrossIndustryInvoice|urn:oasis:names:specification:ubl|<(\w+:)?Invoice\b/.test(s)) {
          const xml = invoiceXml(body.toString('utf8'));
          if (xml) {
            merge(out, xml, 'invoice XML');
            continue;
          }
        }
        if (/\b(Tj|TJ)\b/.test(s)) texts.push(contentText(s));
      }
      out.text = texts.join('\n').replace(/[ \t]+/g, ' ').slice(0, 20_000);
    } else {
      const img = decodePhoto(bytes, contentType);
      if (img) qrs.push(...scanQr(img));
    }
  } catch (e) {
    reportError('bill capture', e, 'reading embedded data');
  }

  for (const q of qrs) {
    const einv = signedQr(q);
    if (einv) merge(out, einv, 'e-invoice QR code');
    const upi = upiQr(q);
    if (upi && !out.upi) {
      out.upi = upi;
      out.sources.push('UPI QR code');
    }
  }
  const hay = out.text;
  out.gstins = [...new Set(hay.toUpperCase().match(GSTIN_RE) ?? [])];
  if (!out.fields.irn) {
    const irn = IRN_RE.exec(hay)?.[0];
    if (irn) out.fields.irn = irn;
  }
  const jwt = JWT_RE.exec(hay)?.[0];
  if (jwt && !out.sources.includes('e-invoice QR code')) {
    const einv = signedQr(jwt);
    if (einv) merge(out, einv, 'e-invoice QR code');
  }
  if (out.text.trim().length > 40) out.sources.push('PDF text');
  return out;
}

function merge(out: Embedded, f: Partial<BillRead>, source: string) {
  for (const [k, v] of Object.entries(f)) {
    if (v === null || v === undefined || v === '') continue;
    if ((out.fields as Record<string, unknown>)[k] == null) (out.fields as Record<string, unknown>)[k] = v;
  }
  if (!out.sources.includes(source)) out.sources.push(source);
}

/* ------------------------------------------------------------------ */
/* PDF streams                                                          */
/* ------------------------------------------------------------------ */

interface PdfStream {
  dict: string;
  data: Buffer;
}

function pdfStreams(buf: Buffer): PdfStream[] {
  left = MAX_FILE;
  const s = buf.toString('latin1');
  const out: PdfStream[] = [];
  let i = 0;
  while ((i = s.indexOf('stream', i)) !== -1 && out.length < 5000) {
    if (s.slice(i - 3, i) === 'end') {
      i += 6;
      continue;
    }
    let start = i + 6;
    if (s[start] === '\r') start++;
    if (s[start] !== '\n') {
      i += 6;
      continue;
    }
    start++;
    const objAt = s.lastIndexOf(' obj', i);
    const dict = s.slice(objAt >= 0 && i - objAt < 4000 ? objAt : Math.max(0, i - 4000), i);
    const lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let end = lenM ? start + Number(lenM[1]) : -1;
    if (end < 0 || end > s.length || s.slice(end, end + 12).trim().slice(0, 9) !== 'endstream') end = s.indexOf('endstream', start);
    if (end < 0) break;
    out.push({ dict, data: buf.subarray(start, end) });
    i = end + 9;
  }
  return out;
}

/** No page or attachment of a real bill unpacks to more than this; a made-up one could fill the memory. */
const MAX_STREAM = 50 * 1024 * 1024;
/** What one file's streams may unpack to together; starts again with each file (reading is synchronous). */
const MAX_FILE = 200 * 1024 * 1024;
let left = MAX_FILE;

function inflate(data: Buffer): Buffer | null {
  if (left <= 0) return null;
  const out = inflateOne(data);
  // A stream that hit the limit counts in full, so many of them can't keep the server busy.
  left -= out ? out.length : Math.min(MAX_STREAM, data.length * 1000);
  return out;
}

function inflateOne(data: Buffer): Buffer | null {
  try {
    return inflateSync(data, { maxOutputLength: MAX_STREAM });
  } catch {
    try {
      // Tolerate a stray end-of-line or truncated checksum after the data.
      return inflateSync(data, { finishFlush: zc.Z_SYNC_FLUSH, maxOutputLength: MAX_STREAM });
    } catch {
      return null;
    }
  }
}

function decodeStream(st: PdfStream): Buffer | null {
  const filters = [...st.dict.matchAll(/\/(FlateDecode|DCTDecode|ASCIIHexDecode|ASCII85Decode|LZWDecode|CCITTFaxDecode|JBIG2Decode|JPXDecode)/g)].map((m) => m[1]);
  if (!filters.length) return st.data;
  if (filters.length === 1 && filters[0] === 'FlateDecode') return inflate(st.data);
  return null;
}

/** How many pages a PDF has, as far as it says. Newer files keep their page list in packed streams. */
export function pdfPages(buf: Buffer): number {
  const count = (s: string) => (s.match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length;
  let n = count(buf.toString('latin1'));
  for (const st of pdfStreams(buf)) if (/\/ObjStm/.test(st.dict)) n += count((decodeStream(st) ?? Buffer.alloc(0)).toString('latin1'));
  return n;
}

/** Text shown by a page's content stream: literal strings in Tj / TJ. Fonts with custom encodings come out garbled and are ignored by the searches. */
function contentText(s: string): string {
  const parts: string[] = [];
  // Strings, and the operators that start a new line (T*, Td, TD, ', ", ET).
  const re = /\((?:\\.|[^\\)])*\)|T\*|\bT[dD]\b|\bET\b|['"](?=\s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) && parts.length < 20_000) {
    const t = m[0];
    if (t[0] === '(') parts.push(unescapePdf(t.slice(1, -1)));
    else parts.push('\n');
  }
  return parts.join('');
}

function unescapePdf(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c: string) => {
    if (/^[0-7]+$/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return ({ n: '\n', r: '\r', t: '\t', b: '', f: '', '(': '(', ')': ')', '\\': '\\' } as Record<string, string>)[c] ?? c;
  });
}

/* ------------------------------------------------------------------ */
/* Images and QR codes                                                  */
/* ------------------------------------------------------------------ */

interface Gray {
  width: number;
  height: number;
  /** One byte per pixel, 0 = black. */
  data: Uint8Array;
}

const numIn = (dict: string, key: string) => {
  const m = new RegExp(`/${key}\\s+(\\d+)`).exec(dict);
  return m ? Number(m[1]) : 0;
};

function pdfImage(st: PdfStream): Gray | null {
  const d = st.dict;
  const width = numIn(d, 'Width');
  const height = numIn(d, 'Height');
  if (!width || !height || width * height > MAX_PIXELS) return null;
  // Photos of whole pages are left to the AI; QR codes are small, square-ish images.
  if (/\/DCTDecode/.test(d)) return jpegGray(st.data);
  if (!/\/FlateDecode/.test(d) || /\/(DCTDecode|JPXDecode|JBIG2Decode|CCITTFaxDecode)/.test(d)) return null;
  const raw = inflate(st.data);
  if (!raw) return null;
  const mask = /\/ImageMask\s+true/.test(d);
  const bpc = mask ? 1 : numIn(d, 'BitsPerComponent') || 8;
  const comps = mask || /\/DeviceGray|\/CalGray/.test(d) ? 1 : /\/DeviceRGB|\/CalRGB/.test(d) ? 3 : /\/DeviceCMYK/.test(d) ? 4 : 0;
  if (!comps || (bpc !== 8 && bpc !== 1)) return null;
  const rowBytes = Math.ceil((width * comps * bpc) / 8);
  const predictor = numIn(d, 'Predictor');
  const rows = predictor >= 10 ? pngUnfilter(raw, rowBytes, Math.max(1, Math.ceil((comps * bpc) / 8)), height) : raw;
  if (!rows || rows.length < rowBytes * height) return null;
  const invert = /\/Decode\s*\[\s*1(\.0)?\s+0(\.0)?\s*\]/.test(d);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes;
    for (let x = 0; x < width; x++) {
      let v: number;
      if (bpc === 1) v = (rows[row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
      else if (comps === 1) v = rows[row + x];
      else if (comps === 3) v = (rows[row + x * 3] * 3 + rows[row + x * 3 + 1] * 6 + rows[row + x * 3 + 2]) / 10;
      else v = 255 - Math.min(255, rows[row + x * 4 + 3] + (rows[row + x * 4] + rows[row + x * 4 + 1] + rows[row + x * 4 + 2]) / 3);
      out[y * width + x] = invert ? 255 - v : v;
    }
  }
  return { width, height, data: out };
}

function pngUnfilter(data: Buffer, rowBytes: number, bpp: number, height: number): Buffer | null {
  const out = Buffer.alloc(rowBytes * height);
  let p = 0;
  for (let y = 0; y < height; y++) {
    if (p + 1 + rowBytes > data.length) return null;
    const type = data[p++];
    const o = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = data[p++];
      const a = x >= bpp ? out[o + x - bpp] : 0;
      const b = y ? out[o - rowBytes + x] : 0;
      const c = x >= bpp && y ? out[o - rowBytes + x - bpp] : 0;
      let v = raw;
      if (type === 1) v = raw + a;
      else if (type === 2) v = raw + b;
      else if (type === 3) v = raw + ((a + b) >> 1);
      else if (type === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[o + x] = v & 255;
    }
  }
  return out;
}

function rgbaToGray(width: number, height: number, rgba: Uint8Array): Gray {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j] * 3 + rgba[j + 1] * 6 + rgba[j + 2]) / 10;
  return { width, height, data };
}

function jpegGray(bytes: Buffer): Gray | null {
  try {
    const img = jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 1024, tolerantDecoding: true });
    return rgbaToGray(img.width, img.height, img.data);
  } catch {
    return null;
  }
}

function decodePhoto(bytes: Buffer, contentType: string): Gray | null {
  if (contentType === 'image/jpeg') return jpegGray(bytes);
  if (contentType === 'image/png') {
    try {
      const img = PNG.sync.read(bytes);
      if (img.width * img.height > MAX_PIXELS) return null;
      return rgbaToGray(img.width, img.height, img.data);
    } catch {
      return null;
    }
  }
  return null;
}

/** Whole image, then a half-size copy (very large photos), then small codes enlarged with a white margin. */
function scanQr(img: Gray): string[] {
  const tries: Gray[] = [img];
  if (Math.max(img.width, img.height) > 2400) tries.push(shrink(img, 2));
  if (Math.max(img.width, img.height) < 300) tries.unshift(enlarge(img));
  for (const t of tries) {
    const rgba = new Uint8ClampedArray(t.width * t.height * 4);
    for (let i = 0; i < t.data.length; i++) {
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = t.data[i];
      rgba[i * 4 + 3] = 255;
    }
    const hit = jsQR(rgba, t.width, t.height, { inversionAttempts: 'attemptBoth' });
    if (hit?.data) return [hit.data];
  }
  return [];
}

function shrink(img: Gray, f: number): Gray {
  const width = Math.floor(img.width / f);
  const height = Math.floor(img.height / f);
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = img.data[y * f * img.width + x * f];
  return { width, height, data };
}

function enlarge(img: Gray): Gray {
  const f = Math.max(1, Math.ceil(400 / Math.max(img.width, img.height)));
  const pad = Math.ceil(Math.max(img.width, img.height) * 0.15) * f;
  const width = img.width * f + pad * 2;
  const height = img.height * f + pad * 2;
  const data = new Uint8Array(width * height).fill(255);
  for (let y = 0; y < img.height * f; y++)
    for (let x = 0; x < img.width * f; x++) data[(y + pad) * width + x + pad] = img.data[Math.floor(y / f) * img.width + Math.floor(x / f)];
  return { width, height, data };
}

/* ------------------------------------------------------------------ */
/* QR payloads                                                          */
/* ------------------------------------------------------------------ */

const ddmmyyyy = (s: unknown): string | null => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s ?? '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};
const amount = (v: unknown): number | null => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null;
};

/** GST e-invoice signed QR code: a JWT from the IRP whose `data` claim holds the invoice summary. */
function signedQr(s: string): Partial<BillRead> | null {
  const m = JWT_RE.exec(s.trim());
  if (!m) return null;
  try {
    const payload = JSON.parse(Buffer.from(m[0].split('.')[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    const d = (typeof payload.data === 'string' ? JSON.parse(payload.data) : payload.data ?? payload) as Record<string, unknown>;
    if (!d || (!d.SellerGstin && !d.DocNo)) return null;
    return {
      vendorGstin: d.SellerGstin ? String(d.SellerGstin).toUpperCase() : null,
      buyerGstin: d.BuyerGstin ? String(d.BuyerGstin).toUpperCase() : null,
      invoiceNumber: d.DocNo ? String(d.DocNo) : null,
      invoiceDate: ddmmyyyy(d.DocDt),
      totalAmount: amount(d.TotInvVal),
      irn: d.Irn ? String(d.Irn) : null,
      isCreditNote: d.DocTyp === 'CRN' ? true : undefined,
    };
  } catch {
    return null;
  }
}

function upiQr(s: string): Embedded['upi'] | null {
  if (!/^upi:\/\/pay\?/i.test(s.trim())) return null;
  try {
    const q = new URL(s.trim()).searchParams;
    const payee = q.get('pa');
    if (!payee) return null;
    return { payee, name: q.get('pn') ?? undefined, amount: amount(q.get('am')) ?? undefined };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Invoice XML (Factur-X / ZUGFeRD CII and UBL)                         */
/* ------------------------------------------------------------------ */

const tag = (xml: string, name: string) => {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([^<]*)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1].trim().replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : null;
};
const block = (xml: string, name: string) => {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1] : '';
};
const yyyymmdd = (s: string | null) => {
  if (!s) return null;
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s.trim());
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

function invoiceXml(xml: string): Partial<BillRead> | null {
  if (/CrossIndustryInvoice/.test(xml)) {
    const seller = block(xml, 'SellerTradeParty');
    const sum = block(xml, 'SpecifiedTradeSettlementHeaderMonetarySummation');
    const taxId = /<(?:\w+:)?ID\b[^>]*schemeID="(?:VA|GST|FC)"[^>]*>([^<]+)</.exec(seller)?.[1] ?? null;
    return {
      invoiceNumber: tag(block(xml, 'ExchangedDocument'), 'ID'),
      invoiceDate: yyyymmdd(tag(block(xml, 'IssueDateTime'), 'DateTimeString')),
      dueDate: yyyymmdd(tag(block(xml, 'DueDateDateTime'), 'DateTimeString')),
      vendorName: tag(seller, 'Name'),
      vendorGstin: taxId && GSTIN_ONE.test(taxId.toUpperCase()) ? taxId.toUpperCase() : null,
      poNumber: tag(block(xml, 'BuyerOrderReferencedDocument'), 'IssuerAssignedID'),
      currency: tag(xml, 'InvoiceCurrencyCode'),
      taxableAmount: amount(tag(sum, 'TaxBasisTotalAmount')),
      totalTax: amount(tag(sum, 'TaxTotalAmount')),
      totalAmount: amount(tag(sum, 'GrandTotalAmount')),
    };
  }
  if (/urn:oasis:names:specification:ubl|<(\w+:)?Invoice\b/.test(xml)) {
    const head = xml.split(/<(?:\w+:)?(?:AccountingSupplierParty|InvoiceLine)\b/)[0];
    const supplier = block(xml, 'AccountingSupplierParty');
    const totals = block(xml, 'LegalMonetaryTotal');
    const companyId = tag(block(supplier, 'PartyTaxScheme'), 'CompanyID');
    const inv = {
      invoiceNumber: tag(head.replace(/<(\w+:)?(OrderReference|AdditionalDocumentReference|BillingReference)\b[\s\S]*?<\/(\w+:)?\2>/g, ''), 'ID'),
      invoiceDate: yyyymmdd(tag(head, 'IssueDate')),
      dueDate: yyyymmdd(tag(head, 'DueDate')),
      vendorName: tag(supplier, 'RegistrationName') ?? tag(supplier, 'Name'),
      vendorGstin: companyId && GSTIN_ONE.test(companyId.toUpperCase()) ? companyId.toUpperCase() : null,
      poNumber: tag(block(xml, 'OrderReference'), 'ID'),
      currency: tag(head, 'DocumentCurrencyCode'),
      taxableAmount: amount(tag(totals, 'TaxExclusiveAmount')),
      totalTax: amount(tag(block(xml, 'TaxTotal'), 'TaxAmount')),
      totalAmount: amount(tag(totals, 'TaxInclusiveAmount') ?? tag(totals, 'PayableAmount')),
    };
    return inv.invoiceNumber || inv.totalAmount != null ? inv : null;
  }
  return null;
}
