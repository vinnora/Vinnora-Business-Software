import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { ChevronLeft } from 'lucide-react';
import { PrintButton } from '@/components/print/print-button';
import type { CurrentUser } from '@/lib/auth/current';
import { PRINTABLE } from '@/lib/crm/documents';
import { sharePath } from '@/lib/crm/share-link';
import { activeDocTemplate } from '@/lib/templates/documents';
import { financeOf, FONT_STACKS, QR_PIXELS, UPI_APP_NAMES, upiLink } from '@/lib/finance/settings';
import { getRecord, listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
import { currencyOf } from '@/lib/finance/system';
import { amountInWords, formatDateIN, formatMoney, formatNumberIN, STATES } from '@/lib/india';

type CU = NonNullable<CurrentUser>;

/** Union territories without a legislature charge UTGST instead of SGST. */
const UTGST_STATES = ['04', '26', '31', '35', '38'];

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const stateLabel = (name: string) => {
  const s = STATES.find((x) => x.name === name);
  return s ? `${s.name} (${s.code})` : name;
};

function addressLines(v: Record<string, unknown>, prefix: string) {
  const cityLine = [str(v[`${prefix}City`]), str(v[`${prefix}Pincode`])].filter(Boolean).join(' - ');
  return [str(v[`${prefix}Street`]), str(v[`${prefix}Locality`]), cityLine, str(v[`${prefix}State`]) && stateLabel(str(v[`${prefix}State`]))].filter(Boolean);
}

/** A quotation, sales order or invoice laid out for A4, as seen by `cu`. `backHref` null = the customer's view. */
export async function DocumentView({ cu, object, id, backHref }: { cu: CU; object: string; id: string; backHref: string | null }) {
  const doc = PRINTABLE[object];
  if (!doc) notFound();
  let record: RecordView;
  try {
    record = (await getRecord(cu, object, id)).record;
  } catch (e) {
    if (e instanceof RecordError) notFound();
    throw e;
  }
  const v = record.values;
  const code = await currencyOf(cu.org.id, v);
  const money = (n: unknown, opts?: { symbol?: boolean }) => formatMoney(n, code, opts);

  // Customer (or vendor): GSTIN and a fallback address when the document has none.
  const party = doc.party ?? { field: 'customer', object: 'Customer', label: 'Bill to' };
  let customer: RecordView | null = null;
  if (typeof v[party.field] === 'string') {
    try {
      customer = (await getRecord(cu, party.object, String(v[party.field]))).record;
    } catch {
      customer = null;
    }
  }
  const cv = customer?.values ?? {};
  const billTo = addressLines(v, 'billing').length ? addressLines(v, 'billing') : addressLines(cv, 'billing').length ? addressLines(cv, 'billing') : addressLines(cv, 'address');
  let shipTo = addressLines(v, 'shipping');
  if (object === 'PurchaseOrder' && typeof v.deliverTo === 'string') {
    try {
      const w = (await getRecord(cu, 'Warehouse', v.deliverTo)).record;
      shipTo = [str(w.values.name), ...addressLines(w.values, 'address')];
    } catch {
      // not readable: left out
    }
  }
  const customerGstin = str(v.customerGstin) || str(cv.gstin);

  let lines: RecordView[] = [];
  try {
    lines = (await listAllRecords(cu, doc.lineObject, { parentField: doc.parentField, parentId: record.id, sortField: 'name', sortDir: 'asc' }, 500)).records;
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
  }
  // Optional extras on a quotation are listed apart and left out of the total.
  const optional = lines.filter((l) => l.values.isOptional === true);
  lines = lines.filter((l) => l.values.isOptional !== true);
  // Discounts can be printed, or folded into the rate.
  const showDisc = v.showDiscount !== false;
  const rateOf = (lv: Record<string, unknown>) => (showDisc || !num(lv.quantity) ? lv.unitPrice : num(lv.taxableValue) / num(lv.quantity));

  const org = cu.org;
  const orgState = STATES.find((s) => s.code === org.stateCode);
  // The tax is shown but not charged: the customer pays it to the government.
  const rcm = v.reverseCharge === true && v.taxInTotal !== true;
  const intra = num(v.igst) === 0 && num(v.totalTax) > 0;
  const sLabel = org.stateCode && UTGST_STATES.includes(org.stateCode) ? 'UTGST' : 'SGST';
  const grand = num(v.grandTotal);
  const tax = num(v.totalTax) + num(v.freightTax);
  // Taxed freight is part of the value the tax is on; untaxed freight is added after it.
  const freight = num(v.shippingCharges) > 0 ? <TotalRow label={num(v.freightTax) > 0 ? 'Freight (GST at the rate of the goods)' : 'Freight / other charges'} value={money(v.shippingCharges)} /> : null;
  const title = doc.title(v);
  const facts = doc.facts.filter(([f]) => str(v[f]));
  const pay = org.settings?.payment ?? {};
  const fin = financeOf(org.settings);
  // The document's active template (Settings → object → Templates), else the standard Finance look.
  const saved = activeDocTemplate(org.settings, object);
  const tpl = saved ? { ...fin.template, style: saved.style, accent: saved.accent, font: saved.font, logoUrl: saved.logoUrl, footer: saved.footer, signatory: saved.signatory } : fin.template;
  const sender = saved?.sender ?? {};
  const rcpt = { showContact: true, showGstin: true, showShipTo: true, ...(saved?.recipient ?? {}) };
  const sellerName = str(sender.name) || org.legalName || org.name;
  const sellerGstin = str(sender.gstin) || org.gstin;
  const qrSet = fin.paymentQr;
  const accent = tpl.accent;
  const compact = tpl.style === 'compact';
  const modern = tpl.style === 'modern';
  // Amount to pay: the balance on an invoice, the order / quotation total for an advance.
  const due = object === 'Invoice' ? Math.max(0, num(v.balanceDue)) : grand;
  const upiId = qrSet.upiId || pay.upiId;
  const foreign = num(v.exchangeRate) > 0 && num(v.exchangeRate) !== 1;
  const showQr = Boolean(upiId) && !foreign && qrSet.enabled && qrSet.on.includes(object) && !(object === 'Invoice' && due <= 0);
  const upi = showQr && upiId
    ? upiLink({
        upiId,
        payee: qrSet.payeeName || pay.payeeName || org.legalName || org.name,
        amount: qrSet.includeAmount ? due : undefined,
        note: (qrSet.note || '{number}').replace('{number}', str(v.name)),
        reference: str(v.name),
      })
    : null;
  const qr = upi ? await QRCode.toString(upi, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) : null;
  const qrPx = QR_PIXELS[qrSet.size];
  const payHref = object === 'Invoice' && qrSet.payLink && due > 0 && !foreign ? `${sharePath('Invoice', record.id)}/pay` : null;
  const hasBank = Boolean(pay.accountNumber && pay.ifsc);

  return (
    <div className="min-h-screen bg-gray-100 print:bg-white">
      <style>{`@page { size: A4; margin: 12mm; } @media print { html, body { background: #fff; } }`}</style>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-white/90 px-4 py-2.5 backdrop-blur print:hidden">
        {backHref ? (
          <Link href={backHref} className="btn-ghost !px-2">
            <ChevronLeft className="h-4 w-4" /> Back
          </Link>
        ) : (
          <p className="text-sm font-medium">
            {title} {str(v.name)} from {org.legalName || org.name}
          </p>
        )}
        <p className="hidden text-sm text-muted sm:block">In the print window, choose “Save as PDF” as the destination.</p>
        <div className="ml-auto">
          <PrintButton />
        </div>
      </div>

      <article
        className={`mx-auto my-6 w-full max-w-[210mm] bg-white ${compact ? 'p-6 text-[11px]' : 'p-8 text-[12px]'} leading-snug text-gray-900 shadow-sm print:my-0 print:max-w-none print:p-0 print:shadow-none`}
        style={{ fontFamily: FONT_STACKS[tpl.font ?? 'sans'] }}
      >
        {/* Seller and document */}
        <header
          className={`flex items-start gap-6 ${modern ? '-mx-8 -mt-8 mb-1 p-8 pb-5 text-white print:mx-0 print:mt-0 print:px-4 [&_.text-gray-700]:text-white/85' : 'border-b-2 pb-4'}`}
          style={modern ? { background: accent, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' } : { borderColor: accent }}
        >
          {tpl.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- an external logo of any size, printed as is
            <img src={tpl.logoUrl} alt="" className="h-14 max-w-[140px] shrink-0 object-contain" />
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold">{sellerName}</h1>
            {str(sender.address) ? (
              <p className="whitespace-pre-line text-gray-700">{str(sender.address)}</p>
            ) : (
              <>
                {org.address && <p className="whitespace-pre-line text-gray-700">{org.address}</p>}
                {(org.city || org.pincode) && <p className="text-gray-700">{[org.city, org.pincode].filter(Boolean).join(' - ')}</p>}
              </>
            )}
            {(str(sender.phone) || str(sender.email)) && <p className="text-gray-700">{[str(sender.phone), str(sender.email)].filter(Boolean).join(' · ')}</p>}
            {orgState && <p className="text-gray-700">State: {orgState.name} (Code {orgState.code})</p>}
            <p className="mt-1">
              {sellerGstin && (
                <span className="mr-4">
                  <b>GSTIN:</b> <span className="font-mono">{sellerGstin}</span>
                </span>
              )}
              {org.pan && (
                <span>
                  <b>PAN:</b> <span className="font-mono">{org.pan}</span>
                </span>
              )}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-xl font-bold uppercase tracking-wide" style={modern ? undefined : { color: accent }}>
              {title}
            </p>
            <p className="mt-1 font-semibold">{str(v.name)}</p>
            <dl className="mt-1 space-y-0.5">
              {facts.map(([f, label]) => (
                <div key={f}>
                  <dt className="inline text-gray-600">{label}: </dt>
                  <dd className="inline">{/date/i.test(f) || f === 'validUntil' || f === 'expectedDelivery' ? formatDateIN(v[f]) : str(v[f])}</dd>
                </div>
              ))}
            </dl>
          </div>
          {qr && qrSet.position === 'header' && (
            <div className="shrink-0 rounded bg-white p-1.5 text-center text-gray-700">
              <div className="[&_svg]:h-full [&_svg]:w-full" style={{ width: qrPx * 0.8, height: qrPx * 0.8 }} dangerouslySetInnerHTML={{ __html: qr }} />
              <p className="mt-0.5 max-w-[110px] text-[9px] leading-tight">{qrSet.caption || 'Scan to pay by UPI'}</p>
            </div>
          )}
        </header>

        {/* Customer */}
        <section className="grid grid-cols-2 gap-6 border-b border-gray-300 py-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{rcpt.label || party.label}</p>
            <p className="font-semibold">{record.refNames[party.field] || str(cv.name) || '—'}</p>
            {rcpt.showContact && record.refNames.contact && <p>Attn: {record.refNames.contact}</p>}
            {billTo.map((l) => (
              <p key={l} className="whitespace-pre-line text-gray-700">
                {l}
              </p>
            ))}
            {rcpt.showGstin && customerGstin && (
              <p className="mt-1">
                <b>GSTIN:</b> <span className="font-mono">{customerGstin}</span>
              </p>
            )}
          </div>
          <div>
            {rcpt.showShipTo && shipTo.length > 0 && (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{object === 'PurchaseOrder' ? 'Deliver to' : 'Ship to'}</p>
                {shipTo.map((l) => (
                  <p key={l} className="whitespace-pre-line text-gray-700">
                    {l}
                  </p>
                ))}
              </>
            )}
            {str(v.placeOfSupply) && (
              <p className="mt-1">
                <b>Place of supply:</b> {stateLabel(str(v.placeOfSupply))}
              </p>
            )}
            {v.reverseCharge === true && <p className="mt-1 font-semibold">Tax payable on reverse charge: Yes{rcm && ' (by the recipient)'}</p>}
          </div>
        </section>
        {str(v.subject) && (
          <p className="pt-3">
            <b>Subject:</b> {str(v.subject)}
          </p>
        )}

        {/* Lines; scrolls sideways on a phone, full width on paper. */}
        <div className="mt-3 overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[34rem] border-collapse sm:min-w-0 print:min-w-0">
          <thead>
            <tr className="border-y border-gray-900 text-left text-[10px] uppercase tracking-wider">
              <th className="py-1.5 pr-2">#</th>
              <th className="py-1.5 pr-2">Item</th>
              <th className="py-1.5 pr-2">HSN/SAC</th>
              <th className="py-1.5 pr-2 text-right">Qty</th>
              <th className="py-1.5 pr-2 text-right">Rate</th>
              {showDisc && <th className="py-1.5 pr-2 text-right">Disc.</th>}
              <th className="py-1.5 pr-2 text-right">Taxable</th>
              <th className="py-1.5 pr-2 text-right">GST</th>
              <th className="py-1.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={showDisc ? 9 : 8} className="py-4 text-center text-gray-500">
                  No line items.
                </td>
              </tr>
            )}
            {lines.map((l, i) => {
              const lv = l.values;
              return (
                <tr key={l.id} className="border-b border-gray-200 align-top">
                  <td className="py-1.5 pr-2 tabular-nums">{i + 1}</td>
                  <td className="py-1.5 pr-2">
                    <span className="font-medium">{l.refNames.product || str(lv.name)}</span>
                    {str(lv.description) && <span className="block text-gray-600">{str(lv.description)}</span>}
                  </td>
                  <td className="py-1.5 pr-2 font-mono">{str(lv.hsnCode)}</td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                    {formatNumberIN(lv.quantity, Number.isInteger(num(lv.quantity)) ? 0 : 2)} {str(lv.unit)}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{money(rateOf(lv), { symbol: false })}</td>
                  {showDisc && <td className="py-1.5 pr-2 text-right tabular-nums">{num(lv.discount) ? `${formatNumberIN(lv.discount, 2)}%` : '—'}</td>}
                  <td className="py-1.5 pr-2 text-right tabular-nums">{money(lv.taxableValue, { symbol: false })}</td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                    {str(lv.gstRate)}%<span className="block text-gray-600">{money(lv.taxAmount, { symbol: false })}</span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{money(rcm ? lv.taxableValue : lv.lineTotal, { symbol: false })}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>

        {optional.length > 0 && (
          <section className="mt-3 break-inside-avoid">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Optional extras (not included in the total)</p>
            <table className="mt-1 w-full border-collapse">
              <tbody>
                {optional.map((l) => (
                  <tr key={l.id} className="border-b border-gray-200 align-top">
                    <td className="py-1 pr-2">
                      <span className="font-medium">{l.refNames.product || str(l.values.name)}</span>
                      {str(l.values.description) && <span className="block text-gray-600">{str(l.values.description)}</span>}
                    </td>
                    <td className="whitespace-nowrap py-1 pr-2 text-right tabular-nums">
                      {formatNumberIN(l.values.quantity, Number.isInteger(num(l.values.quantity)) ? 0 : 2)} {str(l.values.unit)}
                    </td>
                    <td className="py-1 text-right tabular-nums">{money(l.values.lineTotal, { symbol: false })} incl. GST</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {rcm && num(v.totalTax) > 0 && (
          <p className="mt-2 break-inside-avoid">
            GST of {money(tax)} on this invoice is payable by the recipient under reverse charge and is not included in the total.
          </p>
        )}

        {/* Totals */}
        {/* Stacked on a phone; side by side from sm up and always on paper. */}
        <section className="mt-3 flex flex-col gap-3 break-inside-avoid sm:flex-row sm:items-start sm:gap-6 print:flex-row print:items-start print:gap-6">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Amount in words</p>
            <p className="font-medium">{amountInWords(grand, code)}</p>
          </div>
          <table className="w-full sm:w-72 sm:shrink-0 print:w-72 print:shrink-0">
            <tbody className="tabular-nums">
              <TotalRow label="Taxable value" value={money(v.subtotal)} />
              {num(v.freightTax) > 0 && freight}
              {rcm ? (
                <TotalRow label="GST charged (reverse charge)" value={money(0)} />
              ) : intra ? (
                <>
                  <TotalRow label="CGST" value={money(v.cgst)} />
                  <TotalRow label={sLabel} value={money(v.sgst)} />
                </>
              ) : (
                <TotalRow label="IGST" value={money(v.igst)} />
              )}
              {!(num(v.freightTax) > 0) && freight}
              <tr className="border-t-2 text-[13px] font-bold" style={{ borderColor: accent, color: accent === '#111827' ? undefined : accent }}>
                <td className="py-1.5">Grand total</td>
                <td className="py-1.5 text-right">{money(grand)}</td>
              </tr>
              {object === 'Invoice' && (num(v.amountReceived) > 0 || num(v.creditNotes) > 0 || num(v.tdsDeducted) > 0) && (
                <>
                  {num(v.amountReceived) > 0 && <TotalRow label="Received" value={money(v.amountReceived)} />}
                  {num(v.tdsDeducted) > 0 && <TotalRow label="TDS deducted" value={money(v.tdsDeducted)} />}
                  {num(v.creditNotes) > 0 && <TotalRow label="Credit notes" value={money(v.creditNotes)} />}
                  <tr className="font-semibold">
                    <td className="py-0.5">Balance due</td>
                    <td className="py-0.5 text-right">{money(v.balanceDue)}</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </section>

        {/* Terms */}
        {str(v.vendorMessage) && <p className="mt-3 whitespace-pre-line rounded border border-gray-200 p-2 text-gray-800">{str(v.vendorMessage)}</p>}
        {str(v.terms) && object === 'PurchaseOrder' && (
          <p className="mt-2 whitespace-pre-line text-gray-700">
            <b>Terms:</b> {str(v.terms)}
          </p>
        )}
        {(str(v.paymentTerms) || str(v.deliveryTerms) || str(v.termsAndConditions) || str(v.notes)) && (
          <section className="mt-5 break-inside-avoid border-t border-gray-300 pt-3">
            {(str(v.paymentTerms) || str(v.deliveryTerms)) && (
              <p className="mb-2">
                {str(v.paymentTerms) && (
                  <span className="mr-6">
                    <b>Payment:</b> {str(v.paymentTerms)}
                  </span>
                )}
                {str(v.deliveryTerms) && (
                  <span>
                    <b>Delivery / freight:</b> {str(v.deliveryTerms)}
                  </span>
                )}
              </p>
            )}
            {str(v.termsAndConditions) && (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Terms &amp; conditions</p>
                <p className="whitespace-pre-line text-gray-700">{str(v.termsAndConditions)}</p>
              </>
            )}
            {str(v.notes) && <p className="mt-2 whitespace-pre-line text-gray-700">{str(v.notes)}</p>}
          </section>
        )}

        {/* Pay */}
        {((qr && qrSet.position === 'payment') || hasBank || payHref) && (
          <section className="mt-5 flex break-inside-avoid items-start gap-5 rounded border border-gray-300 p-3">
            {qr && qrSet.position === 'payment' && (
              <div className="shrink-0 text-center">
                <div className="mx-auto [&_svg]:h-full [&_svg]:w-full" style={{ width: qrPx, height: qrPx }} dangerouslySetInnerHTML={{ __html: qr }} />
                <p className="mt-1 max-w-[140px] text-[10px] text-gray-600">{qrSet.caption || 'Scan to pay by UPI'}</p>
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{object === 'Invoice' ? 'Payment details' : 'For advance payment'}</p>
              {upiId && (
                <p>
                  <b>UPI:</b> {upiId}
                  {due > 0 && <span className="text-gray-600"> · {money(due)} due</span>}
                </p>
              )}
              {hasBank && (
                <>
                  {pay.accountName && (
                    <p>
                      <b>Account name:</b> {pay.accountName}
                    </p>
                  )}
                  <p>
                    <b>A/c no.:</b> <span className="font-mono">{pay.accountNumber}</span> · <b>IFSC:</b> <span className="font-mono">{pay.ifsc}</span>
                  </p>
                  {(pay.bankName || pay.branch) && <p className="text-gray-700">{[pay.bankName, pay.branch].filter(Boolean).join(', ')}</p>}
                </>
              )}
              {qr && qrSet.showApps && <p className="text-[10px] text-gray-600">Pay with {UPI_APP_NAMES.join(', ')}.</p>}
              {payHref && (
                <p className="mt-1">
                  <b>Pay online:</b>{' '}
                  <a href={payHref} className="underline" style={{ color: accent }}>
                    {payHref.length > 60 ? 'open the payment page' : payHref}
                  </a>
                </p>
              )}
              <p className="mt-1 text-[10px] text-gray-500">Please mention {str(v.name)} as the payment reference.</p>
            </div>
          </section>
        )}

        {/* Signature */}
        <footer className="mt-10 flex break-inside-avoid items-end justify-between gap-6">
          <div className="text-[10px] text-gray-500">
            {tpl.footer && <p className="mb-1 whitespace-pre-line text-gray-700">{tpl.footer}</p>}
            <p>{object === 'Invoice' ? 'This is a computer-generated invoice.' : 'This is a computer-generated document.'}</p>
          </div>
          <div className="text-right">
            <p>For {sellerName}</p>
            <div className="h-12" />
            <p className="border-t border-gray-400 pt-1 text-gray-700">{tpl.signatory || 'Authorised Signatory'}</p>
          </div>
        </footer>
      </article>
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <tr>
      <td className="py-0.5 text-gray-700">{label}</td>
      <td className="py-0.5 text-right">{value}</td>
    </tr>
  );
}
