/**
 * CGST + SGST, or IGST, for documents that carry one GST amount: vendor bills by the vendor's state, and
 * credit and debit notes as the invoice or bill they correct. Server-only.
 */
import { STATES, stateCodeOf } from '@/lib/india';
import { rawRecords, num, round2, str, type CU, type RawRecord } from './system';

type Values = Record<string, unknown>;
export interface TaxSplit {
  cgst: number;
  sgst: number;
  igst: number;
  /** The other party's state is not known, so IGST is a guess. */
  unknown: boolean;
}

/** Exports and supplies to a SEZ. */
export const isZeroRated = (v: Values) => v.invoiceType === 'Export Invoice' || v.igstOnly === true;

const stateOf = (v: Values | undefined) => {
  if (!v) return null;
  const g = str(v.gstin);
  return (/^\d{2}/.test(g) ? g.slice(0, 2) : null) ?? stateCodeOf(str(v.addressState)) ?? stateCodeOf(str(v.billingState));
};

export async function gstSplitter(cu: CU) {
  const orgId = cu.org.id;
  const maps = new Map<string, Promise<Map<string, RawRecord>>>();
  const find = async (object: string, id: unknown) => {
    if (!maps.has(object)) maps.set(object, rawRecords(orgId, object, undefined, 50000).then((l) => new Map(l.map((r) => [r.id, r]))));
    return (await maps.get(object)!).get(str(id));
  };
  const home = cu.org.stateCode;
  const cut = (gst: number, state: string | null, always = false): TaxSplit => {
    const local = !always && Boolean(home) && state === home;
    const cgst = local ? round2(gst / 2) : 0;
    return { cgst, sgst: local ? round2(gst - cgst) : 0, igst: local ? 0 : round2(gst), unknown: gst !== 0 && !always && !state };
  };
  const bill = async (v: Values, gst = num(v.gstAmount)): Promise<TaxSplit> => {
    const vendor = (await find('Vendor', v.vendor))?.data;
    return cut(gst, stateOf(vendor), vendor?.gstRegistration === 'Overseas');
  };
  return {
    bill,
    /** The invoice a note is against, when there is one. */
    invoice: async (v: Values) => await find('Invoice', v.invoice),
    customer: async (v: Values) => await find('Customer', v.customer),
    note: async (v: Values): Promise<TaxSplit & { zero: boolean; place: string }> => {
      const gst = num(v.gstAmount);
      if (v.noteType === 'Vendor Debit Note') {
        const b = (await find('VendorBill', v.vendorBill))?.data;
        return { ...(await bill({ vendor: v.vendor || b?.vendor }, gst)), zero: false, place: '' };
      }
      const inv = (await find('Invoice', v.invoice))?.data;
      const customer = (await find('Customer', v.customer || inv?.customer))?.data;
      const zero = inv ? isZeroRated(inv) : ['SEZ', 'Overseas'].includes(str(customer?.gstRegistration));
      const code = stateCodeOf(str(inv?.placeOfSupply)) ?? stateOf(customer);
      return { ...cut(gst, code, zero), zero, place: STATES.find((s) => s.code === code)?.name ?? '' };
    },
  };
}
