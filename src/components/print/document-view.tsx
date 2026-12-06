import Link from 'next/link';
import { notFound } from 'next/navigation';
import QRCode from 'qrcode';
import { ChevronLeft } from 'lucide-react';
import { PrintButton } from '@/components/print/print-button';
import type { CurrentUser } from '@/lib/auth/current';
import { PRINTABLE } from '@/lib/crm/documents';
import { getRecord, listAllRecords, RecordError, type RecordView } from '@/lib/data/records';
import { amountInWords, formatDateIN, formatINR, formatNumberIN, STATES } from '@/lib/india';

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

  // Customer: GSTIN and a fallback address when the document has none.
  let customer: RecordView | null = null;
  if (typeof v.customer === 'string') {
    try {
      customer = (await getRecord(cu, 'Customer', v.customer)).record;
    } catch {
      customer = null;
    }
  }
  const cv = customer?.values ?? {};
  const billTo = addressLines(v, 'billing').length ? addressLines(v, 'billing') : addressLines(cv, 'billing');
  const shipTo = addressLines(v, 'shipping');
  const customerGstin = str(v.customerGstin) || str(cv.gstin);

  let lines: RecordView[] = [];
  try {
    lines = (await listAllRecords(cu, doc.lineObject, { parentField: doc.parentField, parentId: record.id, sortField: 'name', sortDir: 'asc' }, 500)).records;
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
  }

  const org = cu.org;
  const orgState = STATES.find((s) => s.code === org.stateCode);
  const intra = num(v.igst) === 0 && num(v.totalTax) > 0;
  const sLabel = org.stateCode && UTGST_STATES.includes(org.stateCode) ? 'UTGST' : 'SGST';
  const grand = num(v.grandTotal);
  const title = doc.title(v);
  const facts = doc.facts.filter(([f]) => str(v[f]));
  const pay = org.settings?.payment ?? {};
  const due = object === 'Invoice' ? (num(v.balanceDue) > 0 ? num(v.balanceDue) : 0) : 0;
  const upi = pay.upiId
    ? `upi://pay?${new URLSearchParams({ pa: pay.upiId, pn: pay.payeeName || org.legalName || org.name, ...(due ? { am: due.toFixed(2) } : {}), cu: 'INR', tn: str(v.name).slice(0, 50) })}`
    : null;
  const qr = upi ? await QRCode.toString(upi, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' }) : null;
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

      <article className="mx-auto my-6 w-full max-w-[210mm] bg-white p-8 text-[12px] leading-snug text-gray-900 shadow-sm print:my-0 print:max-w-none print:p-0 print:shadow-none">
        {/* Seller and document */}
        <header className="flex items-start gap-6 border-b-2 border-gray-900 pb-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold">{org.legalName || org.name}</h1>
            {org.address && <p className="whitespace-pre-line text-gray-700">{org.address}</p>}
            {(org.city || org.pincode) && <p className="text-gray-700">{[org.city, org.pincode].filter(Boolean).join(' - ')}</p>}
            {orgState && <p className="text-gray-700">State: {orgState.name} (Code {orgState.code})</p>}
            <p className="mt-1">
              {org.gstin && (
                <span className="mr-4">
                  <b>GSTIN:</b> <span className="font-mono">{org.gstin}</span>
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
            <p className="text-xl font-bold uppercase tracking-wide">{title}</p>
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
        </header>

        {/* Customer */}
        <section className="grid grid-cols-2 gap-6 border-b border-gray-300 py-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Bill to</p>
            <p className="font-semibold">{record.refNames.customer || str(cv.name) || '—'}</p>
            {record.refNames.contact && <p>Attn: {record.refNames.contact}</p>}
            {billTo.map((l) => (
              <p key={l} className="whitespace-pre-line text-gray-700">
                {l}
              </p>
            ))}
            {customerGstin && (
              <p className="mt-1">
                <b>GSTIN:</b> <span className="font-mono">{customerGstin}</span>
              </p>
            )}
          </div>
          <div>
            {shipTo.length > 0 && (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Ship to</p>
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
            {v.reverseCharge === true && <p className="mt-1 font-semibold">Tax payable on reverse charge: Yes</p>}
          </div>
        </section>
        {str(v.subject) && (
          <p className="pt-3">
            <b>Subject:</b> {str(v.subject)}
          </p>
        )}

        {/* Lines */}
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-y border-gray-900 text-left text-[10px] uppercase tracking-wider">
              <th className="py-1.5 pr-2">#</th>
              <th className="py-1.5 pr-2">Item</th>
              <th className="py-1.5 pr-2">HSN/SAC</th>
              <th className="py-1.5 pr-2 text-right">Qty</th>
              <th className="py-1.5 pr-2 text-right">Rate</th>
              <th className="py-1.5 pr-2 text-right">Disc.</th>
              <th className="py-1.5 pr-2 text-right">Taxable</th>
              <th className="py-1.5 pr-2 text-right">GST</th>
              <th className="py-1.5 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 && (
              <tr>
                <td colSpan={9} className="py-4 text-center text-gray-500">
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
                  <td className="py-1.5 pr-2 text-right tabular-nums">{formatINR(lv.unitPrice, { symbol: false })}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{num(lv.discount) ? `${formatNumberIN(lv.discount, 2)}%` : '—'}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{formatINR(lv.taxableValue, { symbol: false })}</td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                    {str(lv.gstRate)}%<span className="block text-gray-600">{formatINR(lv.taxAmount, { symbol: false })}</span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{formatINR(lv.lineTotal, { symbol: false })}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Totals */}
        <section className="mt-3 flex items-start gap-6 break-inside-avoid">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Amount in words</p>
            <p className="font-medium">{amountInWords(grand)}</p>
          </div>
          <table className="w-72 shrink-0">
            <tbody className="tabular-nums">
              <TotalRow label="Taxable value" value={v.subtotal} />
              {intra ? (
                <>
                  <TotalRow label="CGST" value={v.cgst} />
                  <TotalRow label={sLabel} value={v.sgst} />
                </>
              ) : (
                <TotalRow label="IGST" value={v.igst} />
              )}
              {num(v.shippingCharges) > 0 && <TotalRow label="Freight / other charges" value={v.shippingCharges} />}
              <tr className="border-t-2 border-gray-900 text-[13px] font-bold">
                <td className="py-1.5">Grand total</td>
                <td className="py-1.5 text-right">{formatINR(grand)}</td>
              </tr>
              {object === 'Invoice' && num(v.amountReceived) > 0 && (
                <>
                  <TotalRow label="Received" value={v.amountReceived} />
                  <tr className="font-semibold">
                    <td className="py-0.5">Balance due</td>
                    <td className="py-0.5 text-right">{formatINR(v.balanceDue)}</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
        </section>

        {/* Terms */}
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
        {(qr || hasBank) && (
          <section className="mt-5 flex break-inside-avoid items-start gap-5 rounded border border-gray-300 p-3">
            {qr && upi && (
              <div className="shrink-0 text-center">
                <div className="h-24 w-24 [&_svg]:h-full [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
                <p className="mt-1 text-[10px] text-gray-600">Scan to pay by UPI</p>
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{object === 'Invoice' ? 'Payment details' : 'For advance payment'}</p>
              {pay.upiId && (
                <p>
                  <b>UPI:</b> {pay.upiId}
                  {due > 0 && <span className="text-gray-600"> · {formatINR(due)} due</span>}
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
              <p className="mt-1 text-[10px] text-gray-500">Please mention {str(v.name)} as the payment reference.</p>
            </div>
          </section>
        )}

        {/* Signature */}
        <footer className="mt-10 flex break-inside-avoid items-end justify-between gap-6">
          <p className="text-[10px] text-gray-500">{object === 'Invoice' ? 'This is a computer-generated invoice.' : 'This is a computer-generated document.'}</p>
          <div className="text-right">
            <p>For {org.legalName || org.name}</p>
            <div className="h-12" />
            <p className="border-t border-gray-400 pt-1 text-gray-700">Authorised Signatory</p>
          </div>
        </footer>
      </article>
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: unknown }) {
  return (
    <tr>
      <td className="py-0.5 text-gray-700">{label}</td>
      <td className="py-0.5 text-right">{formatINR(value)}</td>
    </tr>
  );
}
