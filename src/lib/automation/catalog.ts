/** The fixed menu of automation triggers, conditions and actions, with plain-English summaries. Client-safe. */
import type { AutomationAction, FilterCondition } from '@/lib/db/schema';

export type ActionType = AutomationAction['type'];
export type Trigger = 'created' | 'updated' | 'createdOrUpdated';

const an = (word: string) => (/^[aeiou]/i.test(word) ? 'An' : 'A');

export const TRIGGERS: { value: Trigger; label: (obj: string) => string; hint: string }[] = [
  { value: 'created', label: (o) => `A new ${o} is created`, hint: 'Welcome emails, first follow-up, assigning new leads' },
  { value: 'updated', label: (o) => `${an(o)} ${o} is edited`, hint: 'Status changes, stage moves, approvals' },
  { value: 'createdOrUpdated', label: (o) => `${an(o)} ${o} is created or edited`, hint: 'Anything that should happen whenever the conditions are met' },
];

export const ACTIONS: { type: ActionType; label: string; description: string }[] = [
  { type: 'email', label: 'Send Email', description: 'Email the customer, a contact or the owner' },
  { type: 'whatsapp', label: 'Send WhatsApp', description: 'Message a mobile number on the record' },
  { type: 'updateField', label: 'Update a Field', description: 'Set a value on this or a linked record' },
  { type: 'followUp', label: 'Create Follow-up', description: 'Add a to-do with a due date' },
  { type: 'assignOwner', label: 'Assign Owner', description: 'Hand the record to a team member' },
  { type: 'draftInvoice', label: 'Create Draft Invoice', description: 'Bill this order, delivery or the hours worked' },
];

/** Objects "Create Draft Invoice" works on. */
export const DRAFT_INVOICE_SOURCES = ['SalesOrder', 'StockMove', 'Timesheet', 'Project', 'ExpenseClaim', 'Expense'];

export const ACTION_LABEL = Object.fromEntries(ACTIONS.map((a) => [a.type, a.label])) as Record<ActionType, string>;

export const MAX_ACTIONS = 5;
export const MAX_CONDITIONS = 5;

/** Operators offered in conditions, worded for non-technical admins. */
export const CONDITION_OPERATORS: { value: FilterCondition['operator']; label: string; noValue?: boolean; numeric?: boolean }[] = [
  { value: 'equals', label: 'is' },
  { value: 'notEquals', label: 'is not' },
  { value: 'contains', label: 'contains' },
  { value: 'greaterThan', label: 'is more than', numeric: true },
  { value: 'lessThan', label: 'is less than', numeric: true },
  { value: 'isBlank', label: 'is empty', noValue: true },
  { value: 'isNotBlank', label: 'is filled in', noValue: true },
];

export const OPERATOR_LABEL = Object.fromEntries(CONDITION_OPERATORS.map((o) => [o.value, o.label])) as Record<string, string>;

export const UPDATE_MODES: { value: 'value' | 'copy' | 'today' | 'blank'; label: string }[] = [
  { value: 'value', label: 'A value' },
  { value: 'copy', label: 'Copy from a field' },
  { value: 'today', label: 'Today (+ days)' },
  { value: 'blank', label: 'Empty (clear it)' },
];

export interface Option {
  path: string;
  label: string;
}

export function defaultAction(type: ActionType, d: { emailOptions: Option[]; phoneOptions: Option[]; objectLabel: string }): AutomationAction {
  switch (type) {
    case 'email':
      return { type, from: 'owner', to: d.emailOptions[0] ? [d.emailOptions[0].path] : [], otherTo: '', subject: '', body: '' };
    case 'whatsapp':
      return { type, to: d.phoneOptions[0]?.path ?? '', message: '' };
    case 'updateField':
      return { type, target: 'this', field: '', mode: 'value', value: '' };
    case 'followUp':
      return { type, subject: `Follow up on {{name}}`, dueInDays: 1, assignTo: 'owner', priority: 'Normal' };
    case 'assignOwner':
      return { type, userId: '' };
    case 'draftInvoice':
      return { type, issue: false };
  }
}

/** One short line describing an action, for lists and collapsed cards. */
export function summarizeAction(a: AutomationAction, labelOf: (path: string) => string = (p) => p): string {
  switch (a.type) {
    case 'email': {
      const to = [...a.to.map(labelOf), ...(a.otherTo ? [a.otherTo] : [])];
      return `To: ${to.length ? to.join(', ') : '(no recipient)'}${a.subject ? ` — “${a.subject}”` : ''}`;
    }
    case 'whatsapp':
      return `To: ${a.to ? labelOf(a.to) : '(no number)'}`;
    case 'updateField':
      return `Set ${a.field ? labelOf(a.target === 'this' ? a.field : `${a.target}.${a.field}`) : '(field)'} to ${
        a.mode === 'blank' ? 'empty' : a.mode === 'today' ? `today${a.days ? ` + ${a.days} days` : ''}` : a.mode === 'copy' ? labelOf(a.source || '') : `“${a.value ?? ''}”`
      }`;
    case 'followUp':
      return `Follow-up “${a.subject}” due in ${a.dueInDays} day${a.dueInDays === 1 ? '' : 's'}`;
    case 'assignOwner':
      return 'Assign a new owner';
    case 'draftInvoice':
      return a.issue ? 'Create and issue an invoice' : 'Create a draft invoice';
  }
}
