/**
 * Industry packs: extra standard objects a workspace gets when its industry needs them. They are
 * installed at sign-up, or later when an admin sets the industry on the Plan & Industry page, and
 * then behave exactly like the other standard objects.
 */
import type { PicklistValue } from '@/lib/db/schema';
import type { StdField, StdObject } from './standard-objects';

const vals = (def: string | null, ...v: string[]): PicklistValue[] => v.map((value) => ({ value, ...(value === def ? { isDefault: true } : {}) }));
const money = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'currency', settings: { precision: 18, scale: 2 }, ...o });

/** Banks, NBFCs and co-operative societies: customer accounts and the money moving through them. */
const banking: StdObject[] = [
  {
    apiName: 'BankAccount',
    label: 'Bank Account',
    pluralLabel: 'Bank Accounts',
    element: 'fire',
    icon: 'wallet',
    description: 'A customer’s savings, current, deposit or loan account, with its live balance.',
    nameFieldLabel: 'Account Holder Name',
    fields: [
      { apiName: 'accountNumber', label: 'Account No.', type: 'text', required: true, unique: true, locked: true },
      { apiName: 'customer', label: 'Customer', type: 'lookup', settings: { referenceTo: 'Customer', relationshipLabel: 'Bank Accounts' } },
      { apiName: 'accountType', label: 'Account Type', type: 'picklist', required: true, settings: { values: vals('Savings', 'Savings', 'Current', 'Fixed Deposit', 'Recurring Deposit', 'Loan') } },
      { apiName: 'status', label: 'Status', type: 'picklist', locked: true, settings: { values: vals('Active', 'Active', 'Dormant', 'Frozen', 'Closed') } },
      { apiName: 'branch', label: 'Branch', type: 'text' },
      { apiName: 'ifsc', label: 'IFSC', type: 'text', settings: { length: 11 } },
      { apiName: 'holderEmail', label: 'Holder Email', type: 'email', helpText: 'Transaction alerts are emailed here.' },
      { apiName: 'holderMobile', label: 'Holder Mobile', type: 'phone', helpText: 'Transaction alerts are sent here on WhatsApp.' },
      { apiName: 'openedOn', label: 'Opened On', type: 'date' },
      money('openingBalance', 'Opening Balance', { locked: true }),
      money('minimumBalance', 'Minimum Balance'),
      {
        apiName: 'netMovement',
        label: 'Net Deposits − Withdrawals',
        type: 'rollup',
        locked: true,
        settings: {
          rollup: { childObject: 'BankTransaction', relationshipField: 'account', operation: 'sum', field: 'signedAmount', filters: [{ field: 'status', operator: 'notEquals', value: 'Reversed' }] },
          returnType: 'currency',
        },
      },
      { apiName: 'currentBalance', label: 'Available Balance', type: 'formula', locked: true, settings: { formula: 'BLANKVALUE(openingBalance, 0) + netMovement', returnType: 'currency', scale: 2 } },
      { apiName: 'maskedNumber', label: 'Masked Account No.', type: 'formula', locked: true, settings: { formula: '"XXXX" & RIGHT(accountNumber, 4)', returnType: 'text' } },
      { apiName: 'notes', label: 'Notes', type: 'longtext' },
    ],
    listColumns: ['name', 'accountNumber', 'accountType', 'branch', 'currentBalance', 'status'],
    highlights: ['accountNumber', 'accountType', 'currentBalance', 'status'],
  },
  {
    apiName: 'BankTransaction',
    label: 'Transaction',
    pluralLabel: 'Transactions',
    element: 'fire',
    icon: 'receipt',
    description: 'A deposit into or withdrawal from a bank account.',
    nameFieldLabel: 'Transaction No.',
    autoNumber: 'TXN-{0000000}',
    fields: [
      { apiName: 'account', label: 'Account', type: 'masterdetail', required: true, locked: true, settings: { referenceTo: 'BankAccount', relationshipLabel: 'Transactions' } },
      { apiName: 'transactionType', label: 'Type', type: 'picklist', required: true, locked: true, settings: { restricted: true, values: vals('Deposit', 'Deposit', 'Withdrawal') } },
      money('amount', 'Amount', { required: true, locked: true }),
      { apiName: 'transactionDate', label: 'Date', type: 'date', required: true },
      { apiName: 'mode', label: 'Mode', type: 'picklist', settings: { values: vals('Cash', 'Cash', 'UPI', 'NEFT', 'RTGS', 'IMPS', 'Cheque', 'Internal Transfer') } },
      { apiName: 'reference', label: 'UTR / Cheque No.', type: 'text' },
      { apiName: 'panQuoted', label: 'PAN Quoted', type: 'pan', helpText: 'Needed for cash deposits of ₹50,000 or more (Income-tax Rule 114B).' },
      { apiName: 'status', label: 'Status', type: 'picklist', locked: true, settings: { values: vals('Completed', 'Completed', 'Reversed') } },
      { apiName: 'signedAmount', label: 'Signed Amount', type: 'formula', locked: true, settings: { formula: 'IF(ISPICKVAL(transactionType, "Withdrawal"), -amount, amount)', returnType: 'currency', scale: 2 } },
      { apiName: 'narration', label: 'Narration', type: 'longtext' },
    ],
    listColumns: ['name', 'account', 'transactionType', 'amount', 'mode', 'transactionDate'],
    highlights: ['account', 'transactionType', 'amount', 'transactionDate'],
  },
];

export interface IndustryPack {
  objects: StdObject[];
  /** Tabs added to standard apps' navigation, after "home". */
  nav: Record<string, string[]>;
}

export const INDUSTRY_PACKS: Record<string, IndustryPack> = {
  banking: { objects: banking, nav: { crm: ['BankAccount', 'BankTransaction'] } },
};
