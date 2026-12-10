/**
 * Sales rules run inside record saves (from src/lib/crm/hooks.ts): line items priced from price lists
 * with quantity breaks and pack units, sales warnings, quotation templates, coupons, delivery charges,
 * enquiry assignment by team rules and quotas, predicted win chance, gift card payments, loyalty
 * points, product onboarding emails and follower alerts. Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { after } from 'next/server';
import { getDb } from '@/lib/db';
import { records, users } from '@/lib/db/schema';
import { formatINR } from '@/lib/india';
import { adminContext, isId, isoDay, num, patchData, rawRecord, rawRecords, round2, str, type CU, type RawRecord } from '@/lib/finance/system';
import type { ObjectDef } from '@/lib/metadata/describe';
import { issueGiftCards, mirrorPurchaseOrder, recountDispatched, unitInfo } from './fulfil';
import { forgetModel, predictWinChance } from './predict';

type Values = Record<string, unknown>;

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
const yes = (v: unknown) => v === true || v === 'true';

/** Line objects and the document each belongs to. */
export const LINE_PARENT: Record<string, { parent: string; field: string }> = {
  QuotationLine: { parent: 'Quotation', field: 'quotation' },
  SalesOrderLine: { parent: 'SalesOrder', field: 'salesOrder' },
  InvoiceLine: { parent: 'Invoice', field: 'invoice' },
  DealProduct: { parent: 'Deal', field: 'deal' },
};
const PARENT_LINES: Record<string, { line: string; field: string }> = Object.fromEntries(Object.entries(LINE_PARENT).map(([line, p]) => [p.parent, { line, field: p.field }]));
/** Documents with delivery methods, coupons and sales warnings. */
const SELLING = ['Quotation', 'SalesOrder'];

/** Objects with sales rules. */
export const SALES_RULES = new Set(['Enquiry', 'Deal', 'Payment', 'StockMove', 'PurchaseOrder', ...SELLING, ...Object.keys(LINE_PARENT)]);

/* ------------------------------------------------------------------ */
/* Prices                                                              */
/* ------------------------------------------------------------------ */

const activeOn = (v: Values, today: string) => v.isActive !== false && (blank(v.validFrom) || str(v.validFrom) <= today) && (blank(v.validTo) || str(v.validTo) >= today);

/**
 * The price list for a document: its own, else the customer's, else one for the customer's segment,
 * else one for their billing state, else the standard list. Null: standard prices.
 */
export async function priceListFor(orgId: string, header: Values | null, customer: RawRecord | null): Promise<RawRecord | null> {
  const today = isoDay();
  const lists = (await rawRecords(orgId, 'PriceList', undefined, 500)).filter((l) => activeOn(l.data, today));
  if (!lists.length) return null;
  const byId = (id: unknown) => (isId(id) ? (lists.find((l) => l.id === id) ?? null) : null);
  const c = customer?.data ?? {};
  const state = str(c.billingState);
  return (
    byId(header?.priceList) ??
    byId(c.priceList) ??
    (str(c.segment) ? lists.find((l) => l.data.segment === c.segment) : undefined) ??
    (state ? lists.find((l) => Array.isArray(l.data.states) && (l.data.states as string[]).includes(state)) : undefined) ??
    lists.find((l) => yes(l.data.isStandard)) ??
    null
  );
}

/** A product's unit price on a price list for a quantity (in the product's own unit). */
export async function listPrice(orgId: string, product: RawRecord, list: RawRecord | null, baseQty: number): Promise<number> {
  const standard = num(product.data.listPrice);
  if (!list) return standard;
  const today = isoDay();
  const items = (await rawRecords(orgId, 'PriceListItem', sql`${records.data}->>'priceList' = ${list.id} and ${records.data}->>'product' = ${product.id}`, 50))
    .filter((i) => activeOn(i.data, today) && num(i.data.minQuantity) <= Math.max(baseQty, 0))
    .sort((a, b) => num(b.data.minQuantity) - num(a.data.minQuantity));
  if (items[0]) return num(items[0].data.unitPrice);
  const off = num(list.data.discountPercent);
  return off ? round2(standard * (1 - off / 100)) : standard;
}


/** The document a line belongs to, with its customer. */
async function lineHeader(orgId: string, lineApi: string, next: Values) {
  const p = LINE_PARENT[lineApi];
  const header = p ? await rawRecord(orgId, p.parent, next[p.field]) : null;
  const customer = header ? await rawRecord(orgId, 'Customer', header.data.customer) : null;
  return { header, customer };
}

/** Product details, price, warnings and automatic offers on a line. */
async function lineRules(cu: CU, obj: ObjectDef, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  if (!isId(next.product)) return;
  const orgId = cu.org.id;
  const product = await rawRecord(orgId, 'Product', next.product);
  if (!product) return;
  const productChanged = isNew || next.product !== before?.product;
  const unitChanged = !isNew && next.unit !== before?.unit;
  if (productChanged) {
    for (const k of ['hsnCode', 'gstRate', 'unit'] as const) if (obj.byApi[k] && blank(next[k]) && !blank(product.data[k])) next[k] = product.data[k];
    if (obj.byApi.description && blank(next.description) && !blank(product.data.variantValues)) next.description = str(product.data.variantValues);
  }
  // Price: from the price list unless one was typed in.
  const typed = isNew ? !blank(next.unitPrice) : num(next.unitPrice) !== num(before?.unitPrice);
  if (!typed && (blank(next.unitPrice) || productChanged || unitChanged) && obj.byApi.unitPrice) {
    const { header, customer } = await lineHeader(orgId, obj.apiName, next);
    const { per, price } = await unitInfo(orgId, product, next.unit);
    const list = await priceListFor(orgId, header?.data ?? null, customer);
    // A unit with its own price (a carton price) uses it; otherwise the base price times the units in it.
    next.unitPrice = price !== null && !list ? price : round2((await listPrice(orgId, product, list, num(next.quantity || 1) * per)) * per);
  }
  // Blocking warnings stop quotations and orders.
  if (productChanged && ['QuotationLine', 'SalesOrderLine'].includes(obj.apiName) && product.data.warningLevel === 'Blocking' && !blank(product.data.salesWarning)) {
    errors.product ||= `${product.name} can't be sold: ${str(product.data.salesWarning)}`;
  }
  // Automatic offers (promotions without a code, in percent) on new lines without a discount.
  if (isNew && obj.byApi.discount && blank(next.discount) && obj.apiName !== 'InvoiceLine') {
    const today = isoDay();
    const auto = (await rawRecords(orgId, 'Promotion', sql`coalesce(${records.data}->>'code', '') = ''`, 100)).filter(
      (p) => activeOn(p.data, today) && p.data.discountType === 'Percent' && num(p.data.discountValue) > 0 && (!isId(p.data.product) || p.data.product === next.product) && num(p.data.minOrder) === 0,
    );
    const best = Math.max(0, ...auto.map((p) => num(p.data.discountValue)));
    if (best > 0) next.discount = Math.min(100, best);
  }
}

/* ------------------------------------------------------------------ */
/* Coupons                                                             */
/* ------------------------------------------------------------------ */

const lineAmount = (l: Values) => num(l.quantity) * num(l.unitPrice) * (1 - num(l.discount) / 100);

async function documentLines(orgId: string, parentApi: string, id: string) {
  const p = PARENT_LINES[parentApi];
  if (!p) return [];
  return (await rawRecords(orgId, p.line, sql`${records.data}->>${p.field} = ${id}`, 1000)).filter((l) => !yes(l.data.isOptional));
}

/** The promotion for a code, or why it can't be used. */
export async function findPromotion(orgId: string, code: string, subtotal: number | null): Promise<{ promo: RawRecord } | { error: string }> {
  const [promo] = await rawRecords(orgId, 'Promotion', sql`upper(${records.data}->>'code') = ${code.trim().toUpperCase()}`, 1);
  if (!promo) return { error: `No coupon "${code}"` };
  const today = isoDay();
  if (!activeOn(promo.data, today)) return { error: `Coupon ${promo.data.code} is not valid today` };
  if (num(promo.data.maxUses) > 0 && num(promo.data.timesUsed) >= num(promo.data.maxUses)) return { error: `Coupon ${promo.data.code} has been used up` };
  if (subtotal !== null && num(promo.data.minOrder) > 0 && subtotal < num(promo.data.minOrder)) return { error: `Coupon ${promo.data.code} needs an order of at least ${formatINR(promo.data.minOrder)} before GST` };
  return { promo };
}

/** Puts a coupon's discount on the document's lines (on the product it is for, if any). */
async function applyCoupon(cu: CU, parentApi: string, id: string, code: string) {
  const orgId = cu.org.id;
  const lines = await documentLines(orgId, parentApi, id);
  const found = await findPromotion(orgId, code, lines.reduce((s, l) => s + lineAmount(l.data), 0));
  if ('error' in found) return;
  const p = found.promo.data;
  const target = lines.filter((l) => !isId(p.product) || l.data.product === p.product);
  const base = target.reduce((s, l) => s + num(l.data.quantity) * num(l.data.unitPrice), 0);
  if (!base) return;
  const percent = p.discountType === 'Amount' ? Math.min(100, round2((num(p.discountValue) / base) * 100)) : Math.min(100, num(p.discountValue));
  for (const l of target) if (num(l.data.discount) < percent) await patchData(orgId, l.id, { discount: percent });
}

/* ------------------------------------------------------------------ */
/* Delivery charges and warnings                                       */
/* ------------------------------------------------------------------ */

/** Freight from the delivery method and the sales warnings, worked out again after a change. */
export async function refreshDocument(cu: CU, parentApi: string, id: string) {
  if (!SELLING.includes(parentApi)) return;
  const orgId = cu.org.id;
  const doc = await rawRecord(orgId, parentApi, id);
  if (!doc) return;
  const lines = await documentLines(orgId, parentApi, id);
  const productIds = [...new Set(lines.map((l) => l.data.product).filter(isId))];
  const products = productIds.length ? await rawRecords(orgId, 'Product', inArray(records.id, productIds), 1000) : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const warnings: string[] = [];
  const customer = await rawRecord(orgId, 'Customer', doc.data.customer);
  if (customer && !blank(customer.data.salesWarning)) warnings.push(`${customer.name}: ${str(customer.data.salesWarning)}`);
  for (const p of products) if (!blank(p.data.salesWarning)) warnings.push(`${p.name}: ${str(p.data.salesWarning)}`);

  const patch: Values = {};
  const method = await rawRecord(orgId, 'DeliveryMethod', doc.data.deliveryMethod);
  if (method) {
    const subtotal = lines.reduce((s, l) => s + lineAmount(l.data), 0);
    let weight = 0;
    let volume = 0;
    let units = 0;
    for (const l of lines) {
      const p = byId.get(l.data.product as string);
      const q = num(l.data.quantity) * (p ? (await unitInfo(orgId, p, l.data.unit)).per : 1);
      units += q;
      weight += q * num(p?.data.weightKg);
      volume += q * num(p?.data.volumeCbm);
    }
    const m = method.data;
    const charge: Record<string, number> = {
      Free: 0,
      'Fixed Price': num(m.fixedPrice),
      'By Weight': num(m.fixedPrice) + num(m.ratePerKg) * weight,
      'By Volume': num(m.fixedPrice) + num(m.ratePerCbm) * volume,
      'By Quantity': num(m.fixedPrice) + num(m.ratePerUnit) * units,
      'Percent of Order': num(m.fixedPrice) + (subtotal * num(m.percentOfOrder)) / 100,
    };
    let freight = (charge[str(m.pricing)] ?? 0) + (str(m.pricing) === 'Free' ? 0 : num(m.margin));
    if (num(m.freeAbove) > 0 && subtotal >= num(m.freeAbove)) freight = 0;
    patch.shippingCharges = round2(freight);
    const state = str(doc.data.shippingState) || str(doc.data.placeOfSupply);
    const states = Array.isArray(m.states) ? (m.states as string[]) : [];
    if (states.length && state && !states.includes(state)) warnings.push(`${method.name} does not deliver to ${state}`);
  }
  const text = warnings.join('\n') || null;
  if ((doc.data.salesWarning ?? null) !== text) patch.salesWarning = text;
  if (Object.keys(patch).length) await patchData(orgId, id, patch);
}

const ADDRESS_PARTS = ['Street', 'Locality', 'City', 'State', 'Pincode', 'Country'];

/** Customer defaults, blocking warnings, the delivery address, the template and the coupon on a quotation or order. */
async function sellingRules(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  const customerChanged = isNew || next.customer !== before?.customer;
  const customer = await rawRecord(orgId, 'Customer', next.customer);
  if (customer && customerChanged) {
    for (const k of ['priceList', 'deliveryMethod']) if (obj.byApi[k] && blank(next[k]) && isId(customer.data[k])) next[k] = customer.data[k];
  }
  // A blocked customer: no new quotations or orders, and none confirmed.
  const confirming = next.status !== before?.status && !['Draft', 'Cancelled', 'Rejected', 'Expired'].includes(str(next.status));
  if (customer && customer.data.warningLevel === 'Blocking' && !blank(customer.data.salesWarning) && (isNew || customerChanged || confirming)) {
    errors.customer ||= `Sales to ${customer.name} are blocked: ${str(customer.data.salesWarning)}`;
  }
  if (isId(next.deliveryAddress) && (isNew || next.deliveryAddress !== before?.deliveryAddress)) {
    const a = await rawRecord(orgId, 'CustomerAddress', next.deliveryAddress);
    if (a && a.data.customer !== next.customer) errors.deliveryAddress ||= 'This address belongs to another customer';
    else if (a) {
      for (const part of ADDRESS_PARTS) if (obj.byApi[`shipping${part}`]) next[`shipping${part}`] = a.data[`address${part}`] ?? null;
      if (obj.byApi.placeOfSupply && !blank(a.data.addressState)) next.placeOfSupply = a.data.addressState;
    }
  }
  if (obj.apiName === 'Quotation' && isId(next.template) && (isNew || next.template !== before?.template)) {
    const t = await rawRecord(orgId, 'QuotationTemplate', next.template);
    if (t) {
      if (!blank(t.data.termsAndConditions) && (isNew || blank(next.termsAndConditions))) next.termsAndConditions = t.data.termsAndConditions;
      if (num(t.data.validityDays) > 0 && typeof next.quoteDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(next.quoteDate)) {
        const d = new Date(`${next.quoteDate}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + num(t.data.validityDays));
        next.validUntil = d.toISOString().slice(0, 10);
      }
    }
  }
  if (!blank(next.couponCode) && String(next.couponCode).trim().toUpperCase() !== str(before?.couponCode).toUpperCase()) {
    const lines = id ? await documentLines(orgId, obj.apiName, id) : [];
    const found = await findPromotion(orgId, String(next.couponCode), lines.length ? lines.reduce((s, l) => s + lineAmount(l.data), 0) : null);
    if ('error' in found) errors.couponCode ||= found.error;
    else next.couponCode = found.promo.data.code;
  }
  if (obj.apiName === 'SalesOrder' && obj.byApi.trackingLink) {
    const method = !blank(next.trackingNumber) ? await rawRecord(orgId, 'DeliveryMethod', next.deliveryMethod) : null;
    const tpl = str(method?.data.trackingUrl);
    next.trackingLink = tpl ? tpl.replace('{tracking}', encodeURIComponent(str(next.trackingNumber))) : null;
  }
}

/** Lines from a quotation template, on a quotation that has none yet. */
async function applyTemplate(cu: CU, quotationId: string, templateId: string) {
  const orgId = cu.org.id;
  if ((await documentLines(orgId, 'Quotation', quotationId)).length) return;
  const { saveRecord } = await import('@/lib/data/records');
  const lines = (await rawRecords(orgId, 'QuotationTemplateLine', sql`${records.data}->>'template' = ${templateId}`, 200)).sort((a, b) => a.name.localeCompare(b.name));
  for (const l of lines) {
    if (!isId(l.data.product)) continue;
    const input: Values = { quotation: quotationId, product: l.data.product, quantity: num(l.data.quantity) || 1, isOptional: yes(l.data.isOptional) };
    if (!blank(l.data.unitPrice)) input.unitPrice = l.data.unitPrice;
    if (!blank(l.data.discount)) input.discount = l.data.discount;
    if (!blank(l.data.description)) input.description = l.data.description;
    await saveRecord(cu, 'QuotationLine', null, input, { quiet: true, skipDuplicateCheck: true });
  }
}

/* ------------------------------------------------------------------ */
/* Enquiries: team assignment and quotas                               */
/* ------------------------------------------------------------------ */

const csv = (v: unknown) =>
  str(v)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : blank(v) ? [] : String(v).split(';'));

function ruleMatches(rule: Values, e: Values) {
  const sources = list(rule.sources);
  const states = list(rule.states);
  const industries = list(rule.industries);
  const countries = csv(rule.countries);
  if (sources.length && !sources.includes(str(e.source))) return false;
  if (states.length && !states.includes(str(e.state))) return false;
  if (industries.length && !industries.includes(str(e.industry))) return false;
  if (countries.length && !countries.includes((str(e.country) || 'india').toLowerCase())) return false;
  if (num(rule.minValue) > 0 && num(e.expectedValue) < num(rule.minValue)) return false;
  return true;
}

const thisMonth = () => isoDay().slice(0, 7);
const assignedNow = (m: Values) => (m.quotaMonth === thisMonth() ? num(m.assignedThisMonth) : 0);

/** The team for a new enquiry (by the rules, unless one was picked) and the member who gets it. True when assigned. */
async function assignEnquiry(cu: CU, next: Values): Promise<boolean> {
  const orgId = cu.org.id;
  if (!isId(next.team)) {
    const rules = (await rawRecords(orgId, 'AssignmentRule', undefined, 200)).filter((r) => r.data.isActive !== false).sort((a, b) => num(a.data.priority) - num(b.data.priority));
    const rule = rules.find((r) => ruleMatches(r.data, next));
    if (!rule || !isId(rule.data.team)) return false;
    next.team = rule.data.team;
  }
  const team = await rawRecord(orgId, 'SalesTeam', next.team);
  if (!team || team.data.isActive === false || team.data.assignment === 'Manual') return false;
  const members = (await rawRecords(orgId, 'SalesTeamMember', sql`${records.data}->>'team' = ${team.id}`, 200)).filter((m) => m.data.isActive !== false && isId(m.data.user));
  if (!members.length) return false;
  const db = await getDb();
  const active = new Set(
    (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.orgId, orgId), eq(users.isActive, true), inArray(users.id, members.map((m) => m.data.user as string))))
    ).map((u) => u.id),
  );
  const open = members.filter((m) => active.has(m.data.user as string) && (num(m.data.leadQuota) <= 0 || assignedNow(m.data) < num(m.data.leadQuota)));
  if (!open.length) return false;
  // By quota: whoever has used the least of their quota; round robin: whoever has had the fewest.
  const load = (m: RawRecord) => (team.data.assignment === 'Round Robin' || num(m.data.leadQuota) <= 0 ? assignedNow(m.data) / 1000 : assignedNow(m.data) / num(m.data.leadQuota));
  open.sort((a, b) => load(a) - load(b) || assignedNow(a.data) - assignedNow(b.data) || a.name.localeCompare(b.name));
  next.ownerId = open[0].data.user;
  return true;
}

/** Counts a new enquiry against its owner's quota in its team. */
async function countAssignment(orgId: string, saved: Values) {
  if (!isId(saved.team) || !isId(saved.ownerId)) return;
  const [m] = await rawRecords(orgId, 'SalesTeamMember', sql`${records.data}->>'team' = ${saved.team} and ${records.data}->>'user' = ${saved.ownerId}`, 1);
  if (m) await patchData(orgId, m.id, { assignedThisMonth: assignedNow(m.data) + 1, quotaMonth: thisMonth() });
}

/* ------------------------------------------------------------------ */
/* Gift cards and loyalty                                              */
/* ------------------------------------------------------------------ */

/** What is left on a card, not counting one payment (the one being edited). */
export async function cardBalance(orgId: string, card: RawRecord, exceptPayment: string | null = null) {
  const used = (await rawRecords(orgId, 'Payment', sql`${records.data}->>'giftCard' = ${card.id}`, 5000))
    .filter((p) => p.id !== exceptPayment && p.data.status !== 'Bounced')
    .reduce((s, p) => s + num(p.data.amount), 0);
  return round2(num(card.data.initialValue) - used);
}

async function giftCardRules(cu: CU, obj: ObjectDef, id: string | null, next: Values, errors: Record<string, string>) {
  if (!isId(next.giftCard)) return;
  const card = await rawRecord(cu.org.id, 'GiftCard', next.giftCard);
  if (!card) return void (errors.giftCard ||= 'Choose a valid gift card or eWallet');
  if (str(card.data.status || 'Active') !== 'Active' && next.status !== 'Bounced') errors.giftCard ||= `${card.name} is ${str(card.data.status).toLowerCase()}`;
  else if (!blank(card.data.expiresOn) && str(card.data.expiresOn) < isoDay()) errors.giftCard ||= `${card.name} expired on ${str(card.data.expiresOn)}`;
  else if (isId(card.data.customer) && card.data.customer !== next.customer) errors.giftCard ||= `${card.name} belongs to another customer`;
  else {
    const left = await cardBalance(cu.org.id, card, id);
    if (num(next.amount) > left + 0.001) errors.amount ||= `Only ${formatINR(left)} is left on ${card.name}`;
  }
  if (obj.byApi.mode?.settings.values?.some((v) => v.value === 'Gift Card / eWallet')) next.mode = 'Gift Card / eWallet';
}

/** Card used up; loyalty points once an invoice is paid. */
async function afterPayment(cu: CU, saved: Values) {
  const orgId = cu.org.id;
  const card = await rawRecord(orgId, 'GiftCard', saved.giftCard);
  if (card) {
    const left = await cardBalance(orgId, card);
    const status = left <= 0 ? 'Used Up' : str(card.data.status) === 'Used Up' ? 'Active' : null;
    if (status && status !== card.data.status) await patchData(orgId, card.id, { status });
  }
  if (!isId(saved.invoice)) return;
  const admin = (await adminContext(orgId)) ?? cu;
  const { getRecord, saveRecord } = await import('@/lib/data/records');
  const { record: inv } = await getRecord(admin, 'Invoice', saved.invoice);
  if (inv.values.paymentStatus !== 'Paid' || !isId(inv.values.customer)) return;
  // Gift cards bought on the invoice are issued once it is paid.
  await issueGiftCards(cu, saved.invoice);
  const loyalty = cu.org.settings?.sales?.loyalty;
  if (!loyalty?.enabled || num(loyalty.rupeesPerPoint) <= 0) return;
  if ((await rawRecords(orgId, 'LoyaltyEntry', sql`${records.data}->>'invoice' = ${saved.invoice}`, 1)).length) return;
  const points = Math.floor(num(inv.values.grandTotal) / num(loyalty.rupeesPerPoint));
  if (points <= 0) return;
  await saveRecord(admin, 'LoyaltyEntry', null, { customer: inv.values.customer, entryType: 'Earned', points, invoice: saved.invoice, entryDate: isoDay() }, { quiet: true, skipDuplicateCheck: true });
}

/* ------------------------------------------------------------------ */
/* Emails: product onboarding and followers                            */
/* ------------------------------------------------------------------ */

/** Who a document goes to: its contact's email, else the customer's. */
export async function documentEmail(orgId: string, v: Values): Promise<string | null> {
  const contact = await rawRecord(orgId, 'Contact', v.contact ?? v.primaryContact ?? v.convertedContact);
  const customer = await rawRecord(orgId, 'Customer', v.customer);
  const e = str(contact?.data.email) || str(customer?.data.email) || str(v.email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

/** Product onboarding emails when an order is confirmed, each logged as a completed email follow-up. */
async function onboardingEmails(cu: CU, obj: ObjectDef, id: string, saved: Values) {
  const orgId = cu.org.id;
  const products = new Set((await documentLines(orgId, 'SalesOrder', id)).map((l) => l.data.product).filter(isId));
  if (!products.size) return;
  const templates = (await rawRecords(orgId, 'EmailTemplate', sql`${records.data}->>'sendOn' = 'Order Confirmed'`, 200)).filter((t) => t.data.isActive !== false && isId(t.data.product) && products.has(t.data.product as string));
  const to = templates.length ? await documentEmail(orgId, saved) : null;
  if (!to) return;
  const { renderTemplate } = await import('@/lib/automation/engine');
  const { sendEmail } = await import('@/lib/automation/senders');
  const { saveRecord } = await import('@/lib/data/records');
  for (const t of templates) {
    const subject = await renderTemplate(cu, obj, id, saved, str(t.data.subject));
    const text = await renderTemplate(cu, obj, id, saved, str(t.data.body));
    await saveRecord(
      cu,
      'FollowUp',
      null,
      { name: `Emailed: ${subject}`.slice(0, 255), type: 'Email', status: 'Completed', dueDate: isoDay(), relatedObject: 'SalesOrder', relatedId: id, comments: `To ${to}\n\n${text}`.slice(0, 5000) },
      { quiet: true, skipDuplicateCheck: true },
    );
    after(() => sendEmail({ fromName: cu.org.name, replyTo: cu.user.email, to: [to], subject, text }).then((r) => r.status === 'failed' && console.error('[onboarding email]', r.message)));
  }
}

/** The user's follow of a record, if they follow it. */
export async function isFollowing(userId: string, orgId: string, object: string, id: string) {
  return (
    await rawRecords(orgId, 'RecordFollow', sql`${records.data}->>'user' = ${userId} and ${records.data}->>'relatedObject' = ${object} and ${records.data}->>'relatedId' = ${id}`, 1)
  )[0] ?? null;
}

/** Tells followers (other than whoever made the change) that a record moved stage or status. */
export async function notifyFollowers(cu: CU, obj: ObjectDef, id: string, saved: Values, before: Values) {
  const field = ['stage', 'status'].find((f) => obj.byApi[f] && saved[f] !== before[f]);
  if (!field) return;
  const orgId = cu.org.id;
  const follows = await rawRecords(orgId, 'RecordFollow', sql`${records.data}->>'relatedObject' = ${obj.apiName} and ${records.data}->>'relatedId' = ${id}`, 200);
  const ids = [...new Set(follows.map((f) => f.data.user).filter((u): u is string => isId(u) && u !== cu.user.id))];
  if (!ids.length) return;
  const db = await getDb();
  const to = (await db.select({ email: users.email }).from(users).where(and(eq(users.orgId, orgId), eq(users.isActive, true), inArray(users.id, ids)))).map((u) => u.email).filter(Boolean);
  if (!to.length) return;
  const label = obj.byApi[field].label;
  const subject = `${obj.label} ${str(saved.name)}: ${label} is now ${str(saved[field])}`;
  const origin = process.env.APP_URL?.replace(/\/+$/, '');
  const text = `${cu.user.name} changed the ${label.toLowerCase()} of ${obj.label.toLowerCase()} ${str(saved.name)} from ${str(before[field]) || '(none)'} to ${str(saved[field])}.${origin ? `\n\n${origin}/app/crm/${obj.apiName}/${id}` : ''}\n\nYou get this because you follow this ${obj.label.toLowerCase()}.`;
  const { sendEmail } = await import('@/lib/automation/senders');
  after(() => sendEmail({ fromName: cu.org.name, to, subject, text }).then((r) => r.status === 'failed' && console.error('[follower email]', r.message)));
}

/* ------------------------------------------------------------------ */
/* Entry points                                                        */
/* ------------------------------------------------------------------ */

/** Before a save. Returns true when it assigned the enquiry's owner (so the plain round robin is skipped). */
export async function salesBeforeSave(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, errors: Record<string, string>, before: Values | null): Promise<boolean> {
  if (LINE_PARENT[obj.apiName]) await lineRules(cu, obj, next, isNew, before, errors);
  if (SELLING.includes(obj.apiName)) await sellingRules(cu, obj, id, next, isNew, before, errors);
  if (obj.apiName === 'Payment' && obj.byApi.giftCard) await giftCardRules(cu, obj, id, next, errors);
  if (obj.apiName === 'Deal' && next.stage !== before?.stage) {
    if (obj.byApi.stageChangedAt) next.stageChangedAt = new Date().toISOString();
    const guides = await rawRecords(cu.org.id, 'StageGuide', sql`${records.data}->>'stage' = ${str(next.stage)}`, 50);
    const guide = guides.find((g) => isId(next.team) && g.data.team === next.team) ?? guides.find((g) => !isId(g.data.team));
    if (guide && !blank(guide.data.probability) && (isNew ? blank(next.probability) : num(next.probability) === num(before?.probability))) next.probability = num(guide.data.probability);
  }
  if (obj.apiName === 'Enquiry') {
    if (obj.byApi.winProbability && cu.org.settings?.sales?.predictive?.enabled !== false) next.winProbability = await predictWinChance(cu.org.id, next);
    // Rules only replace the default owner (whoever is creating it), never an owner picked on purpose.
    if (isNew && next.ownerId === cu.user.id && obj.byApi.team) return assignEnquiry(cu, next);
  }
  return false;
}

export async function salesAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  const orgId = cu.org.id;
  const line = LINE_PARENT[obj.apiName];
  if (line && SELLING.includes(line.parent) && isId(saved[line.field])) await refreshDocument(cu, line.parent, saved[line.field] as string);
  if (SELLING.includes(obj.apiName)) {
    if (obj.apiName === 'Quotation' && isId(saved.template) && (isNew || saved.template !== before?.template)) await applyTemplate(cu, id, saved.template);
    if (!blank(saved.couponCode) && saved.couponCode !== before?.couponCode) await applyCoupon(cu, obj.apiName, id, String(saved.couponCode));
    await refreshDocument(cu, obj.apiName, id);
    if (obj.apiName === 'SalesOrder' && saved.status === 'Confirmed' && before?.status !== 'Confirmed') {
      if (!blank(saved.couponCode)) {
        const [promo] = await rawRecords(orgId, 'Promotion', sql`upper(${records.data}->>'code') = ${str(saved.couponCode).toUpperCase()}`, 1);
        if (promo) await patchData(orgId, promo.id, { timesUsed: num(promo.data.timesUsed) + 1 });
      }
      await onboardingEmails(cu, obj, id, saved);
    }
  }
  if (obj.apiName === 'PurchaseOrder' && (saved.status === 'Sent' || saved.status === 'Confirmed') && saved.status !== before?.status) await mirrorPurchaseOrder(cu, id, saved);
  // Deliveries and returns against an order: its lines' dispatched quantities and its status.
  if (obj.apiName === 'StockMove') {
    const orders = new Set([saved.salesOrder, before?.salesOrder].filter(isId));
    if ((saved.moveType === 'Delivery' || saved.moveType === 'Customer Return') && (saved.status === 'Done' || before?.status === 'Done')) {
      for (const o of orders) await recountDispatched(cu, o);
    }
  }
  if (obj.apiName === 'Payment') await afterPayment(cu, saved);
  if (obj.apiName === 'Enquiry') {
    if (isNew) await countAssignment(orgId, saved);
    const closed = (s: unknown) => s === 'Converted' || s === 'Not Interested';
    if (closed(saved.status) !== closed(before?.status)) forgetModel(orgId);
    if (!blank(saved.visitorId)) {
      const visits = await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'visitorId' = ${str(saved.visitorId)} and coalesce(${records.data}->>'enquiry', '') = ''`, 500);
      for (const v of visits) await patchData(orgId, v.id, { enquiry: id });
    }
  }
}
