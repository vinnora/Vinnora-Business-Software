/**
 * The charts each app's home dashboard starts with. Everyone gets these until they (or an admin, for
 * everyone) change the dashboard; each one can be edited like a component the user made. Client-safe.
 */
import type { FilterCondition } from '@/lib/db/schema';
import type { DashboardComponent } from './types';

const not = (field: string, ...values: string[]): FilterCondition[] => values.map((value) => ({ field, operator: 'notEquals', value }));
const is = (field: string, value: string): FilterCondition => ({ field, operator: 'equals', value });
const c = (x: Omit<DashboardComponent, 'filters' | 'scope'> & Partial<Pick<DashboardComponent, 'filters' | 'scope'>>): DashboardComponent => ({ filters: [], scope: 'all', ...x });

const INVOICED = not('status', 'Draft', 'Cancelled');
const ENQUIRY_SOURCES = c({ id: 'std-enq-source', title: 'Enquiries by source (90 days)', object: 'Enquiry', view: 'donut', measure: { op: 'count' }, groupBy: { field: 'source' }, period: { field: 'createdAt', range: 'last90' } });

export const STANDARD_COMPONENTS: Record<string, DashboardComponent[]> = {
  crm: [
    c({ id: 'std-pipeline', title: 'Open pipeline by stage', object: 'Deal', view: 'bar', measure: { op: 'sum', field: 'amount' }, groupBy: { field: 'stage' }, filters: not('stage', 'Won', 'Lost') }),
    c({ id: 'std-won', title: 'Won deals by month', object: 'Deal', view: 'line', measure: { op: 'sum', field: 'amount' }, groupBy: { field: 'closeDate', dateBucket: 'month' }, filters: [is('stage', 'Won')], period: { field: 'closeDate', range: 'last12m' } }),
    ENQUIRY_SOURCES,
    c({ id: 'std-tickets', title: 'Tickets by status and priority (90 days)', object: 'Ticket', view: 'matrix', measure: { op: 'count' }, groupBy: { field: 'status' }, groupBy2: { field: 'priority' }, period: { field: 'createdAt', range: 'last90' } }),
  ],
  finance: [
    c({ id: 'std-invoiced', title: 'Invoiced by month', object: 'Invoice', view: 'bar', measure: { op: 'sum', field: 'grandTotal' }, groupBy: { field: 'invoiceDate', dateBucket: 'month' }, filters: INVOICED, period: { field: 'invoiceDate', range: 'last12m' } }),
    c({ id: 'std-to-collect', title: 'To collect, by customer', object: 'Invoice', view: 'table', measure: { op: 'sum', field: 'balanceDue' }, groupBy: { field: 'customer' }, filters: INVOICED }),
    c({ id: 'std-to-pay', title: 'To pay, by vendor', object: 'VendorBill', view: 'table', measure: { op: 'sum', field: 'balanceDue' }, groupBy: { field: 'vendor' }, filters: not('status', 'Draft', 'Cancelled') }),
    c({ id: 'std-expenses', title: 'Expenses by category (this year)', object: 'Expense', view: 'donut', measure: { op: 'sum', field: 'amount' }, groupBy: { field: 'category' }, period: { field: 'expenseDate', range: 'thisYear' } }),
  ],
  operations: [
    c({ id: 'std-work-orders', title: 'Work orders by status', object: 'WorkOrder', view: 'donut', measure: { op: 'count' }, groupBy: { field: 'status' } }),
    c({ id: 'std-stock-moves', title: 'Stock moved by type (30 days)', object: 'StockMove', view: 'bar', measure: { op: 'sum', field: 'value' }, groupBy: { field: 'moveType' }, filters: [is('status', 'Done')], period: { field: 'moveDate', range: 'last30' } }),
  ],
  marketing: [
    ENQUIRY_SOURCES,
    c({ id: 'std-enq-month', title: 'Enquiries by month', object: 'Enquiry', view: 'line', measure: { op: 'count' }, groupBy: { field: 'createdAt', dateBucket: 'month' }, period: { field: 'createdAt', range: 'last12m' } }),
    c({ id: 'std-campaign-spend', title: 'Campaign spend by type (this year)', object: 'Campaign', view: 'bar', measure: { op: 'sum', field: 'actualCost' }, groupBy: { field: 'campaignType' }, period: { field: 'startDate', range: 'thisYear' } }),
  ],
  people: [
    c({ id: 'std-headcount', title: 'Headcount by department', object: 'Employee', view: 'bar', measure: { op: 'count' }, groupBy: { field: 'department' }, filters: not('status', 'Resigned', 'Terminated') }),
    c({ id: 'std-leave', title: 'Leave taken by type (this year)', object: 'LeaveRequest', view: 'donut', measure: { op: 'sum', field: 'days' }, groupBy: { field: 'leaveType' }, filters: [is('status', 'Approved')], period: { field: 'fromDate', range: 'thisYear' } }),
    c({ id: 'std-joiners', title: 'Joiners by month', object: 'Employee', view: 'line', measure: { op: 'count' }, groupBy: { field: 'dateOfJoining', dateBucket: 'month' }, period: { field: 'dateOfJoining', range: 'last12m' } }),
  ],
  fleet: [
    c({ id: 'std-fleet-revenue', title: 'Revenue by vehicle (this month)', object: 'FleetTrip', view: 'bar', measure: { op: 'sum', field: 'revenue' }, groupBy: { field: 'vehicle' }, period: { field: 'tripDate', range: 'thisMonth' } }),
    c({ id: 'std-fleet-costs', title: 'Running costs by type (this month)', object: 'VehicleLog', view: 'donut', measure: { op: 'sum', field: 'amount' }, groupBy: { field: 'logType' }, period: { field: 'logDate', range: 'thisMonth' } }),
    c({ id: 'std-fleet-km', title: 'Km run per day (30 days)', object: 'FleetTrip', view: 'line', measure: { op: 'sum', field: 'kmRun' }, groupBy: { field: 'tripDate', dateBucket: 'day' }, period: { field: 'tripDate', range: 'last30' } }),
  ],
};
