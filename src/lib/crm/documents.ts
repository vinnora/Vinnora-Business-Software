/** Which records print as a GST document (quotation, sales order, invoice), and how. Client-safe. */

export interface PrintableDoc {
  title: (values: Record<string, unknown>) => string;
  lineObject: string;
  parentField: string;
  /** Header facts shown under the document number: [field, label]. */
  facts: [string, string][];
}

export const PRINTABLE: Record<string, PrintableDoc> = {
  Quotation: {
    title: () => 'Quotation',
    lineObject: 'QuotationLine',
    parentField: 'quotation',
    facts: [
      ['quoteDate', 'Date'],
      ['validUntil', 'Valid until'],
    ],
  },
  SalesOrder: {
    title: () => 'Sales Order',
    lineObject: 'SalesOrderLine',
    parentField: 'salesOrder',
    facts: [
      ['orderDate', 'Order date'],
      ['customerPoNumber', 'Your PO no.'],
      ['customerPoDate', 'PO date'],
      ['expectedDelivery', 'Expected delivery'],
    ],
  },
  Invoice: {
    title: (v) => (v.invoiceType === 'Proforma' ? 'Proforma Invoice' : String(v.invoiceType || 'Tax Invoice')),
    lineObject: 'InvoiceLine',
    parentField: 'invoice',
    facts: [
      ['invoiceDate', 'Invoice date'],
      ['dueDate', 'Due date'],
      ['eWayBillNo', 'E-way bill no.'],
    ],
  },
};

export const isPrintable = (objectApi: string) => objectApi in PRINTABLE;
