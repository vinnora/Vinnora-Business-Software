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
const pin = (v: unknown) => (/^\d{6}$/.test(str(v)) ? Number(str(v)) : 999999);

interface Loaded {
  values: Record<string, unknown>;
  customerName: string;
  customer: Record<string, unknown>;
  lines: Record<string, unknown>[];
  supply: 'B2B' | 'EXPWP' | 'EXPWOP' | 'SEZWP' | 'SEZWOP';
  currency: string;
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

/** GST e-invoice JSON, schema INV-01 version 1.1, ready to upload to the IRP (or send through a GSP). */
export async function gstEInvoice(cu: CU, id: string) {
  const { values: v, customer, customerName, lines, supply, currency } = await load(cu, id);
  const org = cu.org;
  if (!org.gstin) throw new EInvoiceError('Add your GSTIN under Settings → Company first.');
  const foreign = supply.startsWith('EXP');
  const buyerGstin = foreign ? 'URP' : str(v.customerGstin) || str(customer.gstin);
  if (!foreign && !buyerGstin) throw new EInvoiceError('E-invoices are for registered customers (B2B), SEZ and exports. This customer has no GSTIN.');
  const pos = foreign ? '96' : (stateCodeOf(str(v.placeOfSupply)) ?? buyerGstin.slice(0, 2));
  const intra = !foreign && pos === org.stateCode;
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
      HsnCd: str(l.hsnCode) || '',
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
  const json = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: supply, RegRev: v.reverseCharge === true ? 'Y' : 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: 'INV', No: str(v.name).slice(0, 16), Dt: ddmmyyyy(str(v.invoiceDate)) },
    SellerDtls: {
      Gstin: org.gstin,
      LglNm: org.legalName || org.name,
      TrdNm: org.name,
      Addr1: (org.address || org.city || 'Address').slice(0, 100),
      Loc: (org.city || 'City').slice(0, 50),
      Pin: pin(org.pincode),
      Stcd: org.stateCode || org.gstin.slice(0, 2),
    },
    BuyerDtls: {
      Gstin: buyerGstin,
      LglNm: customerName.slice(0, 100),
      Pos: pos,
      Addr1: (str(customer.billingStreet) || str(customer.billingCity) || 'Address').slice(0, 100),
      Loc: (str(customer.billingCity) || 'City').slice(0, 50),
      Pin: foreign ? 999999 : pin(customer.billingPincode),
      Stcd: foreign ? '96' : (stateCodeOf(str(customer.billingState)) ?? buyerGstin.slice(0, 2)),
    },
    ItemList: items,
    ValDtls: {
      AssVal: round2(num(v.subtotal)),
      CgstVal: round2(items.reduce((s, i) => s + i.CgstAmt, 0)),
      SgstVal: round2(items.reduce((s, i) => s + i.SgstAmt, 0)),
      IgstVal: round2(items.reduce((s, i) => s + i.IgstAmt, 0)),
      CesVal: 0,
      OthChrg: round2(num(v.shippingCharges)),
      RndOffAmt: round2(num(v.roundOff)),
      TotInvVal: round2(num(v.grandTotal)),
    },
    ...(foreign ? { ExpDtls: { CntCode: countryCode(str(customer.billingCountry)), ...(currency !== 'INR' ? { ForCur: currency } : {}) } } : {}),
  };
  return json;
}

const COUNTRY: Record<string, string> = {
  india: 'IN', 'united states': 'US', usa: 'US', 'united kingdom': 'GB', uk: 'GB', 'united arab emirates': 'AE', uae: 'AE', singapore: 'SG', germany: 'DE', france: 'FR',
  netherlands: 'NL', australia: 'AU', canada: 'CA', japan: 'JP', 'saudi arabia': 'SA', bangladesh: 'BD', 'sri lanka': 'LK', nepal: 'NP', malaysia: 'MY', italy: 'IT', spain: 'ES',
};
const countryCode = (name: string) => (/^[A-Z]{2}$/.test(name) ? name : (COUNTRY[name.trim().toLowerCase()] ?? 'IN'));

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
  const cat = (rate: number) => (rate > 0 ? 'S' : 'Z');
  const shipping = round2(num(v.shippingCharges));
  const lineTotal = round2(num(v.subtotal));
  const taxTotal = round2(num(v.totalTax));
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
    country: countryCode(str(customer.billingCountry) || 'India'),
    taxId: str(v.customerGstin) || str(customer.gstin),
  })}
  </cac:AccountingCustomerParty>
  ${
    shipping
      ? `<cac:AllowanceCharge><cbc:ChargeIndicator>true</cbc:ChargeIndicator><cbc:AllowanceChargeReason>Freight and other charges</cbc:AllowanceChargeReason><cbc:Amount ${C}>${amt(shipping)}</cbc:Amount><cac:TaxCategory><cbc:ID>Z</cbc:ID><cbc:Percent>0</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:AllowanceCharge>`
      : ''
  }
  <cac:TaxTotal>
    <cbc:TaxAmount ${C}>${amt(taxTotal)}</cbc:TaxAmount>${[...byRate.entries()]
      .map(
        ([rate, t]) => `
    <cac:TaxSubtotal>
      <cbc:TaxableAmount ${C}>${amt(t.base + (rate === 0 ? shipping : 0))}</cbc:TaxableAmount>
      <cbc:TaxAmount ${C}>${amt(t.tax)}</cbc:TaxAmount>
      <cac:TaxCategory><cbc:ID>${cat(rate)}</cbc:ID><cbc:Percent>${rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>
    </cac:TaxSubtotal>`,
      )
      .join('')}${
      shipping && !byRate.has(0)
        ? `
    <cac:TaxSubtotal>
      <cbc:TaxableAmount ${C}>${amt(shipping)}</cbc:TaxableAmount>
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
