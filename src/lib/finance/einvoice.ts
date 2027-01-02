/**
 * Electronic invoices for compliance: the GST e-invoice JSON (schema INV-01 v1.1) to upload to the
 * Invoice Registration Portal, and UBL 2.1 XML in the Peppol BIS Billing 3.0 profile for customers
 * abroad (EN 16931). Server-only.
 */
import { getRecord, listAllRecords, RecordError } from '@/lib/data/records';
import { stateCodeOf } from '@/lib/india';
import { isId, num, rawRecord, round2, str, type CU } from './system';

export class EInvoiceError extends Error {}

const UQC: Record<string, string> = { Nos: 'NOS', Pcs: 'PCS', Kg: 'KGS', Gram: 'GMS', Litre: 'LTR', Metre: 'MTR', Box: 'BOX', Set: 'SET', Pair: 'PRS', Dozen: 'DOZ' };
const UNECE: Record<string, string> = { Kg: 'KGM', Gram: 'GRM', Litre: 'LTR', Metre: 'MTR', Hour: 'HUR', Day: 'DAY', Month: 'MON', Pair: 'PR', Dozen: 'DZN', Set: 'SET', Box: 'BX' };

const ddmmyyyy = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

interface Loaded {
  values: Record<string, unknown>;
  customerName: string;
  customer: Record<string, unknown>;
  lines: Record<string, unknown>[];
  supply: 'B2B' | 'EXPWP' | 'EXPWOP' | 'SEZWP' | 'SEZWOP';
  currency: string;
}

/** A credit note as the portal wants it: the lines of its invoice, cut down to what is credited. */
async function loadNote(cu: CU, id: string): Promise<Loaded & { against: { no: string; date: string } }> {
  let rec;
  try {
    rec = (await getRecord(cu, 'CreditNote', id)).record;
  } catch (e) {
    if (e instanceof RecordError) throw new EInvoiceError('Credit note not found');
    throw e;
  }
  const n = rec.values;
  if (n.noteType === 'Vendor Debit Note') throw new EInvoiceError('A debit note to a vendor is not reported as an e-invoice. The vendor issues the credit note.');
  if (n.status === 'Draft' || n.status === 'Cancelled') throw new EInvoiceError('Only issued credit notes can be exported as e-invoices.');
  if (!isId(n.invoice)) throw new EInvoiceError('Choose the invoice this credit note is against first.');
  const inv = await load(cu, n.invoice);
  const taxable = num(n.taxableAmount);
  const tax = num(n.gstAmount);
  const sum = (ls: Record<string, unknown>[], k: string) => ls.reduce((s, l) => s + num(l[k]), 0);
  const fits = (rate: number) => Math.abs((taxable * rate) / 100 - tax) <= 0.05;
  const rates = [...new Set(inv.lines.map((l) => num(l.gstRate)))];
  const one = rates.find(fits);
  // All of it at one rate of the invoice, or spread over its lines when the credit has their mix of rates.
  const from = one !== undefined ? inv.lines.filter((l) => num(l.gstRate) === one) : inv.lines;
  const value = sum(from, 'taxableValue');
  if (value <= 0 || (one === undefined && Math.abs((taxable * sum(from, 'taxAmount')) / value - tax) > 0.05)) throw new EInvoiceError('The GST on this credit note does not match the rates on its invoice. Make one credit note for each GST rate.');
  let [leftBase, leftTax] = [taxable, tax];
  const lines = from.map((l, i) => {
    const last = i === from.length - 1;
    const base = last ? round2(leftBase) : round2((taxable * num(l.taxableValue)) / value);
    const t = last ? round2(leftTax) : round2((base * num(l.gstRate)) / 100);
    leftBase -= base;
    leftTax -= t;
    return { ...l, quantity: 1, unit: '', unitPrice: base, taxableValue: base, taxAmount: t };
  });
  return {
    ...inv,
    values: { ...inv.values, name: n.name, invoiceDate: n.noteDate, subtotal: taxable, shippingCharges: 0, freightTaxed: false, roundOff: 0, grandTotal: num(n.total), exchangeRate: n.exchangeRate },
    lines: lines.filter((l) => l.taxableValue > 0),
    against: { no: str(inv.values.name), date: str(inv.values.invoiceDate) },
  };
}

/** What the portal would refuse, in plain words. Nothing is filled in for the person. */
function missingFor(cu: CU, d: Loaded, foreign: boolean): string[] {
  const { org } = cu;
  const c = d.customer;
  const out: string[] = [];
  const pinOk = (v: unknown) => /^[1-9]\d{5}$/.test(str(v));
  if (!str(org.address)) out.push('your address (Settings → Company)');
  if (!str(org.city)) out.push('your city (Settings → Company)');
  if (!pinOk(org.pincode)) out.push('your PIN code (Settings → Company)');
  if (!str(c.billingStreet)) out.push("the customer's street address");
  if (!str(c.billingCity)) out.push("the customer's city");
  if (!foreign && !pinOk(c.billingPincode)) out.push("the customer's PIN code");
  if (foreign && ['', 'IN'].includes(countryCode(str(c.billingCountry)))) out.push("the customer's country");
  const bare = [...new Set(d.lines.filter((l) => !/^(\d{4}|\d{6}|\d{8})$/.test(str(l.hsnCode))).map((l) => str(l.productName)))];
  if (bare.length) out.push(`the HSN / SAC code of ${bare.slice(0, 5).join(', ')}`);
  if (d.currency !== 'INR' && !(num(d.values.exchangeRate) > 0)) out.push('the exchange rate');
  return out;
}

async function load(cu: CU, id: string): Promise<Loaded> {
  let rec;
  try {
    rec = (await getRecord(cu, 'Invoice', id)).record;
  } catch (e) {
    if (e instanceof RecordError) throw new EInvoiceError('Invoice not found');
    throw e;
  }
  const v = rec.values;
  if (v.status === 'Draft' || v.status === 'Cancelled') throw new EInvoiceError('Only issued invoices can be exported as e-invoices.');
  if (v.invoiceType === 'Proforma') throw new EInvoiceError('A proforma invoice is not a tax invoice.');
  const customer = isId(v.customer) ? ((await rawRecord(cu.org.id, 'Customer', v.customer))?.data ?? {}) : {};
  const lines = (await listAllRecords(cu, 'InvoiceLine', { filters: [{ field: 'invoice', operator: 'equals', value: id }], sortField: 'createdAt', sortDir: 'asc' }, 500)).records.map((r) => ({
    ...r.values,
    productName: r.refNames.product || str(r.values.description) || 'Item',
  }));
  if (!lines.length) throw new EInvoiceError('The invoice has no line items.');
  const fp = isId(v.fiscalPosition) ? await rawRecord(cu.org.id, 'FiscalPosition', v.fiscalPosition) : null;
  const status = str(customer.gstRegistration);
  const taxed = num(v.totalTax) > 0;
  const supply =
    status === 'Overseas' || fp?.data.applies === 'Export' || v.invoiceType === 'Export Invoice'
      ? taxed
        ? 'EXPWP'
        : 'EXPWOP'
      : status === 'SEZ' || fp?.data.applies === 'SEZ'
        ? taxed
          ? 'SEZWP'
          : 'SEZWOP'
        : 'B2B';
  const cur = isId(v.currency) ? await rawRecord(cu.org.id, 'Currency', v.currency) : null;
  return { values: v, customerName: rec.refNames.customer || str(customer.name), customer, lines, supply, currency: str(cur?.data.code).toUpperCase() || 'INR' };
}

/**
 * Taxed freight, shared between the GST rates of the lines by their value: each part is taxed at that
 * rate and goes under the HSN of its biggest line. Empty when the freight carries no GST of its own.
 */
export function freightByRate(v: Record<string, unknown>, lines: Record<string, unknown>[]) {
  const freight = round2(num(v.shippingCharges));
  const value = lines.reduce((s, l) => s + num(l.taxableValue), 0);
  if (v.freightTaxed !== true || freight <= 0 || value <= 0) return [];
  const rates = new Map<number, { rate: number; value: number; tax: number; hsn: string; top: number }>();
  for (const l of lines) {
    const rate = num(l.gstRate);
    const r = rates.get(rate) ?? { rate, value: 0, tax: 0, hsn: '', top: -1 };
    r.value += num(l.taxableValue);
    r.tax += num(l.taxAmount);
    if (num(l.taxableValue) > r.top) Object.assign(r, { top: num(l.taxableValue), hsn: str(l.hsnCode) });
    rates.set(rate, r);
  }
  const parts = [...rates.values()].filter((r) => r.value > 0).map((r) => ({ rate: r.rate, hsn: r.hsn, base: round2((freight * r.value) / value), tax: round2((freight * r.tax) / value) }));
  // The paise left by rounding go on the biggest part that is taxed, so the parts add up to the invoice.
  const big = parts.reduce((m, p) => (p.tax > m.tax || (p.tax === m.tax && p.base > m.base) ? p : m));
  big.base = round2(big.base + freight - parts.reduce((s, p) => s + p.base, 0));
  big.tax = round2(big.tax + num(v.freightTax) - parts.reduce((s, p) => s + p.tax, 0));
  return parts;
}

/**
 * GST e-invoice JSON, schema INV-01 version 1.1, ready to upload to the IRP (or send through a GSP), for
 * an invoice or a credit note to a customer. Amounts are in rupees, whatever the currency of the document.
 */
export async function gstEInvoice(cu: CU, id: string, object: 'Invoice' | 'CreditNote' = 'Invoice') {
  const note = object === 'CreditNote' ? await loadNote(cu, id) : null;
  const doc: Loaded = note ?? (await load(cu, id));
  const { values: v, customer, customerName, supply, currency } = doc;
  const org = cu.org;
  if (v.isOpening === true) throw new EInvoiceError('This invoice was brought forward from your earlier software, where its e-invoice was made.');
  if (!org.gstin) throw new EInvoiceError('Add your GSTIN under Settings → Company first.');
  const foreign = supply.startsWith('EXP');
  const buyerGstin = foreign ? 'URP' : str(v.customerGstin) || str(customer.gstin);
  if (!foreign && !buyerGstin) throw new EInvoiceError('E-invoices are for registered customers (B2B), SEZ and exports. This customer has no GSTIN.');
  const missing = missingFor(cu, doc, foreign);
  if (missing.length) throw new EInvoiceError(`The portal needs these first: ${missing.join('; ')}.`);
  if (!/^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/.test(str(v.name))) throw new EInvoiceError(`${str(v.name)} can't be used: the portal takes numbers of up to 16 letters, digits, / and -, not starting with 0.`);
  const r = currency === 'INR' ? 1 : num(v.exchangeRate);
  const lines: Record<string, unknown>[] = doc.lines.map((l) => ({ ...l, unitPrice: num(l.unitPrice) * r, taxableValue: round2(num(l.taxableValue) * r), taxAmount: round2(num(l.taxAmount) * r) }));
  const pos = foreign ? '96' : (stateCodeOf(str(v.placeOfSupply)) ?? buyerGstin.slice(0, 2));
  // As the invoice charged it: a SEZ unit in our own state still pays IGST.
  const intra = !foreign && num(v.cgst) > 0;
  const items = lines.map((l, i) => {
    const qty = num(l.quantity);
    const price = num(l.unitPrice);
    const gross = round2(qty * price);
    const ass = round2(num(l.taxableValue));
    const tax = round2(num(l.taxAmount));
    const cgst = intra ? round2(tax / 2) : 0;
    return {
      SlNo: String(i + 1),
      PrdDesc: str(l.productName).slice(0, 300),
      IsServc: str(l.hsnCode).startsWith('99') ? 'Y' : 'N',
      HsnCd: str(l.hsnCode),
      Qty: qty,
      Unit: UQC[str(l.unit)] ?? 'OTH',
      UnitPrice: round2(price),
      TotAmt: gross,
      Discount: round2(gross - ass),
      AssAmt: ass,
      GstRt: num(l.gstRate),
      IgstAmt: intra ? 0 : tax,
      CgstAmt: cgst,
      SgstAmt: intra ? round2(tax - cgst) : 0,
      CesRt: 0,
      CesAmt: 0,
      TotItemVal: round2(ass + tax),
    };
  });
  const shipping = round2(num(v.shippingCharges) * r);
  const freight = freightByRate({ ...v, shippingCharges: shipping, freightTax: round2(num(v.freightTax) * r) }, lines);
  for (const f of freight) {
    const cgst = intra ? round2(f.tax / 2) : 0;
    items.push({
      SlNo: String(items.length + 1),
      PrdDesc: 'Freight and other charges',
      IsServc: f.hsn.startsWith('99') ? 'Y' : 'N',
      HsnCd: f.hsn,
      Qty: 1,
      Unit: 'OTH',
      UnitPrice: f.base,
      TotAmt: f.base,
      Discount: 0,
      AssAmt: f.base,
      GstRt: f.rate,
      IgstAmt: intra ? 0 : f.tax,
      CgstAmt: cgst,
      SgstAmt: intra ? round2(f.tax - cgst) : 0,
      CesRt: 0,
      CesAmt: 0,
      TotItemVal: round2(f.base + f.tax),
    });
  }
  const sum = (k: 'AssAmt' | 'CgstAmt' | 'SgstAmt' | 'IgstAmt') => round2(items.reduce((s, i) => s + i[k], 0));
  const other = freight.length ? 0 : shipping;
  const total = round2(num(v.grandTotal) * r);
  // Converting each line to rupees can leave a few paise over: they are part of the round-off.
  const roundOff = r === 1 ? round2(num(v.roundOff)) : round2(total - sum('AssAmt') - (v.reverseCharge === true && v.taxInTotal !== true ? 0 : sum('CgstAmt') + sum('SgstAmt') + sum('IgstAmt')) - other);
  const json = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: supply, RegRev: v.reverseCharge === true ? 'Y' : 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: note ? 'CRN' : 'INV', No: str(v.name), Dt: ddmmyyyy(str(v.invoiceDate)) },
    SellerDtls: {
      Gstin: org.gstin,
      LglNm: org.legalName || org.name,
      TrdNm: org.name,
      Addr1: str(org.address).replace(/\s+/g, ' ').slice(0, 100),
      Loc: str(org.city).slice(0, 50),
      Pin: Number(org.pincode),
      Stcd: org.stateCode || org.gstin.slice(0, 2),
    },
    BuyerDtls: {
      Gstin: buyerGstin,
      LglNm: customerName.slice(0, 100),
      Pos: pos,
      Addr1: str(customer.billingStreet).replace(/\s+/g, ' ').slice(0, 100),
      Loc: str(customer.billingCity).slice(0, 50),
      // The portal's own code for an address outside India.
      Pin: foreign ? 999999 : Number(customer.billingPincode),
      Stcd: foreign ? '96' : (stateCodeOf(str(customer.billingState)) ?? buyerGstin.slice(0, 2)),
    },
    ItemList: items,
    ValDtls: {
      AssVal: sum('AssAmt'),
      CgstVal: sum('CgstAmt'),
      SgstVal: sum('SgstAmt'),
      IgstVal: sum('IgstAmt'),
      CesVal: 0,
      OthChrg: other,
      RndOffAmt: roundOff,
      TotInvVal: total,
      ...(currency !== 'INR' ? { TotInvValFc: round2(num(v.grandTotal)) } : {}),
    },
    ...(note ? { RefDtls: { PrecDocDtls: [{ InvNo: note.against.no, InvDt: ddmmyyyy(note.against.date) }] } } : {}),
    ...(foreign ? { ExpDtls: { CntCode: countryCode(str(customer.billingCountry)), ...(currency !== 'INR' ? { ForCur: currency } : {}) } } : {}),
  };
  return json;
}

const COUNTRY: Record<string, string> = {
  india: 'IN', 'united states': 'US', usa: 'US', 'united kingdom': 'GB', uk: 'GB', 'united arab emirates': 'AE', uae: 'AE', singapore: 'SG', germany: 'DE', france: 'FR',
  netherlands: 'NL', australia: 'AU', canada: 'CA', japan: 'JP', 'saudi arabia': 'SA', bangladesh: 'BD', 'sri lanka': 'LK', nepal: 'NP', malaysia: 'MY', italy: 'IT', spain: 'ES',
};
let byName: Map<string, string> | null = null;
/** The two-letter code of a country, from its code or its English name; '' when it is neither. */
export function countryCode(name: string): string {
  const key = name.trim().toLowerCase();
  if (!byName) {
    byName = new Map(Object.entries(COUNTRY));
    const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
    for (let a = 65; a <= 90; a++) {
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const n = names.of(code)?.toLowerCase();
        if (n && !byName.has(n)) byName.set(n, code);
      }
    }
  }
  if (/^[a-z]{2}$/.test(key) && [...byName.values()].includes(key.toUpperCase())) return key.toUpperCase();
  return byName.get(key) ?? '';
}

const x = (s: unknown) => str(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
const amt = (n: number) => round2(n).toFixed(2);

/** UBL 2.1 invoice in the Peppol BIS Billing 3.0 profile (EN 16931), for customers abroad and Peppol networks. */
export async function ublInvoice(cu: CU, id: string) {
  const { values: v, customer, customerName, lines, currency } = await load(cu, id);
  const org = cu.org;
  const C = `currencyID="${currency}"`;
  const byRate = new Map<number, { base: number; tax: number }>();
  for (const l of lines) {
    const r = num(l.gstRate);
    const t = byRate.get(r) ?? { base: 0, tax: 0 };
    t.base += num(l.taxableValue);
    t.tax += num(l.taxAmount);
    byRate.set(r, t);
  }
  const freight = freightByRate(v, lines);
  for (const f of freight) {
    const t = byRate.get(f.rate)!;
    t.base += f.base;
    t.tax += f.tax;
  }
  const cat = (rate: number) => (rate > 0 ? 'S' : 'Z');
  const shipping = round2(num(v.shippingCharges));
  const lineTotal = round2(num(v.subtotal));
  // Freight without GST of its own goes in at 0%.
  const untaxed = freight.length ? 0 : shipping;
  const taxTotal = round2(num(v.totalTax) + num(v.freightTax));
  const exclusive = round2(lineTotal + shipping);
  const party = (p: { name: string; street: string; city: string; zip: string; region: string; country: string; taxId: string }) => `
    <cac:Party>
      <cac:PartyName><cbc:Name>${x(p.name)}</cbc:Name></cac:PartyName>
      <cac:PostalAddress>
        ${p.street ? `<cbc:StreetName>${x(p.street)}</cbc:StreetName>` : ''}
        ${p.city ? `<cbc:CityName>${x(p.city)}</cbc:CityName>` : ''}
        ${p.zip ? `<cbc:PostalZone>${x(p.zip)}</cbc:PostalZone>` : ''}
        ${p.region ? `<cbc:CountrySubentity>${x(p.region)}</cbc:CountrySubentity>` : ''}
        <cac:Country><cbc:IdentificationCode>${p.country}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      ${p.taxId ? `<cac:PartyTaxScheme><cbc:CompanyID>${x(p.taxId)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}
      <cac:PartyLegalEntity><cbc:RegistrationName>${x(p.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${x(v.name)}</cbc:ID>
  <cbc:IssueDate>${x(str(v.invoiceDate).slice(0, 10))}</cbc:IssueDate>
  ${str(v.dueDate) ? `<cbc:DueDate>${x(str(v.dueDate).slice(0, 10))}</cbc:DueDate>` : ''}
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>
  ${str(v.irn) ? `<cbc:Note>IRN ${x(v.irn)}</cbc:Note>` : ''}
  <cac:AccountingSupplierParty>${party({ name: org.legalName || org.name, street: org.address ?? '', city: org.city ?? '', zip: org.pincode ?? '', region: '', country: 'IN', taxId: org.gstin ?? '' })}
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>${party({
    name: customerName,
    street: str(customer.billingStreet),
    city: str(customer.billingCity),
    zip: str(customer.billingPincode),
    region: str(customer.billingState),
    country: countryCode(str(customer.billingCountry)) || 'IN',
    taxId: str(v.customerGstin) || str(customer.gstin),
  })}
  </cac:AccountingCustomerParty>
  ${
    shipping
      ? (freight.length ? freight : [{ rate: 0, base: shipping }])
          .map((f) => `<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Freight and other charges</cbc:AllowanceChargeReason><cbc:Amount ${C}>${amt(f.base)}</cbc:Amount><cac:TaxCategory><cbc:ID>${cat(f.rate)}</cbc:ID><cbc:Percent>${f.rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:AllowanceCharge>`)
          .join('')
      : ''
  }
  <cac:TaxTotal>
    <cbc:TaxAmount ${C}>${amt(taxTotal)}</cbc:TaxAmount>${[...byRate.entries()]
      .map(
        ([rate, t]) => `
    <cac:TaxSubtotal>
      <cbc:TaxableAmount ${C}>${amt(t.base + (rate === 0 ? untaxed : 0))}</cbc:TaxableAmount>
      <cbc:TaxAmount ${C}>${amt(t.tax)}</cbc:TaxAmount>
      <cac:TaxCategory><cbc:ID>${cat(rate)}</cbc:ID><cbc:Percent>${rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>`,
      )
      .join('')}${
      untaxed && !byRate.has(0)
        ? `
    <cac:TaxSubtotal>
      <cbc:TaxableAmount ${C}>${amt(untaxed)}</cbc:TaxableAmount>
      <cbc:TaxAmount ${C}>0.00</cbc:TaxAmount>
      <cac:TaxCategory><cbc:ID>Z</cbc:ID><cbc:Percent>0</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>`
        : ''
    }
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount ${C}>${amt(lineTotal)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount ${C}>${amt(exclusive)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount ${C}>${amt(exclusive + taxTotal)}</cbc:TaxInclusiveAmount>
    ${shipping ? `<cbc:ChargeTotalAmount ${C}>${amt(shipping)}</cbc:ChargeTotalAmount>` : ''}
    ${num(v.roundOff) ? `<cbc:PayableRoundingAmount ${C}>${amt(num(v.roundOff))}</cbc:PayableRoundingAmount>` : ''}
    <cbc:PayableAmount ${C}>${amt(num(v.grandTotal))}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${lines
    .map((l, i) => {
      const net = round2(num(l.taxableValue));
      const qty = num(l.quantity) || 1;
      return `
  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${UNECE[str(l.unit)] ?? 'C62'}">${qty}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount ${C}>${amt(net)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${x(str(l.productName).slice(0, 200))}</cbc:Name>
      ${str(l.hsnCode) ? `<cac:CommodityClassification><cbc:ItemClassificationCode listID="HS">${x(l.hsnCode)}</cbc:ItemClassificationCode></cac:CommodityClassification>` : ''}
      <cac:ClassifiedTaxCategory><cbc:ID>${cat(num(l.gstRate))}</cbc:ID><cbc:Percent>${num(l.gstRate)}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount ${C}>${(net / qty).toFixed(4)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`;
    })
    .join('')}
</Invoice>
`;
}
