/**
 * People defaults, loaded once from Settings → People (and again safely: only what is missing is
 * added): work entry types, a working schedule, a salary structure with its rules, onboarding and
 * offboarding plans, an appraisal template, skill types and the usual Indian leave types.
 * Server-only.
 */
import { rawRecords, str, type CU } from '@/lib/finance/system';
import { hrSave } from './common';

const WORK_ENTRY_TYPES: [name: string, code: string, kind: string, payPct: number, colour: string][] = [
  ['Attendance', 'WORK100', 'Worked', 100, '#2563eb'],
  ['Home Working', 'WFH', 'Home Working', 100, '#0891b2'],
  ['Public Holiday', 'HOLIDAY', 'Holiday', 100, '#7c3aed'],
  ['Paid Time Off', 'LEAVE_PAID', 'Paid Leave', 100, '#16a34a'],
  ['Unpaid Leave (Loss of Pay)', 'LEAVE_UNPAID', 'Unpaid Leave', 0, '#dc2626'],
  ['Overtime', 'OT', 'Overtime', 200, '#ea580c'],
];

const LEAVE_TYPES: { name: string; code: string; daysPerYear: number; isPaid: boolean; needsDocument?: boolean; carryForward?: boolean; encashable?: boolean; requestUnit?: string; approval?: string; requiresAllocation?: boolean; colour: string; badge: string; workEntryType: string }[] = [
  { name: 'Casual Leave', code: 'CL', daysPerYear: 12, isPaid: true, requestUnit: 'Half Days', approval: 'Manager', colour: '#2563eb', badge: '🌴', workEntryType: 'LEAVE_PAID' },
  { name: 'Sick Leave', code: 'SL', daysPerYear: 12, isPaid: true, needsDocument: true, requestUnit: 'Half Days', approval: 'Manager', colour: '#dc2626', badge: '🤒', workEntryType: 'LEAVE_PAID' },
  { name: 'Earned Leave', code: 'EL', daysPerYear: 15, isPaid: true, carryForward: true, encashable: true, approval: 'Manager then HR', colour: '#16a34a', badge: '🏖', workEntryType: 'LEAVE_PAID' },
  { name: 'Permission (Hours)', code: 'PER', daysPerYear: 0, isPaid: true, requestUnit: 'Hours', approval: 'Manager', requiresAllocation: false, colour: '#0891b2', badge: '⏱', workEntryType: 'LEAVE_PAID' },
  { name: 'Loss of Pay', code: 'LOP', daysPerYear: 0, isPaid: false, approval: 'HR', requiresAllocation: false, colour: '#6b7280', badge: '⛔', workEntryType: 'LEAVE_UNPAID' },
];

const PLANS: { name: string; planType: string; steps: [activity: string, responsible: string, days: number, title: string][] }[] = [
  {
    name: 'Standard onboarding',
    planType: 'Onboarding',
    steps: [
      ['To-do', 'HR Officer', -3, 'Prepare the offer documents, laptop and access'],
      ['Upload Document', 'Employee', 0, 'Upload PAN, Aadhaar, bank details and photo'],
      ['Sign Document', 'Employee', 0, 'Sign the employment contract and policies'],
      ['Meeting', 'Manager', 0, 'Welcome meeting and first-week plan'],
      ['To-do', 'Coach', 1, 'Introduce the team and tools'],
      ['Survey', 'Employee', 30, 'New-joiner feedback survey'],
      ['Meeting', 'Manager', 60, 'Probation check-in'],
    ],
  },
  {
    name: 'Standard offboarding',
    planType: 'Offboarding',
    steps: [
      ['Meeting', 'Manager', -7, 'Hand-over plan'],
      ['To-do', 'HR Officer', -3, 'Prepare the relieving and experience letters'],
      ['To-do', 'Employee', 0, 'Return laptop, ID card and company car'],
      ['Meeting', 'HR Officer', 0, 'Exit interview'],
      ['To-do', 'HR Officer', 7, 'Full and final settlement'],
    ],
  },
];

async function ensure(cu: CU, object: string, name: string, v: Record<string, unknown>, existing: Set<string>) {
  if (existing.has(name.toLowerCase())) return false;
  await hrSave(cu, object, null, { name, ...v });
  existing.add(name.toLowerCase());
  return true;
}
const names = async (orgId: string, object: string) => new Set((await rawRecords(orgId, object, undefined, 5000)).map((r) => r.name.toLowerCase()));

export async function loadPeopleDefaults(cu: CU): Promise<{ added: string[] }> {
  const orgId = cu.org.id;
  const added: string[] = [];
  const codes = new Set((await rawRecords(orgId, 'WorkEntryType', undefined, 500)).map((r) => str(r.data.code)));
  for (const [name, code, kind, payPct, colour] of WORK_ENTRY_TYPES) {
    if (codes.has(code)) continue;
    await hrSave(cu, 'WorkEntryType', null, { name, code, kind, payPct, colour });
    added.push(`work entry type ${code}`);
  }
  const wet = new Map((await rawRecords(orgId, 'WorkEntryType', undefined, 500)).map((r) => [str(r.data.code), r.id]));

  const schedules = await names(orgId, 'WorkSchedule');
  if (await ensure(cu, 'WorkSchedule', 'Monday to Friday, 9 hours', { monHours: 9, tueHours: 9, wedHours: 9, thuHours: 9, friHours: 9, satHours: 0, sunHours: 0, hoursPerDay: 9, fullTimeHours: 45, timezone: cu.org.timezone || 'Asia/Kolkata', isActive: true }, schedules)) added.push('a 5-day schedule');
  if (await ensure(cu, 'WorkSchedule', 'Monday to Saturday, 8 hours', { monHours: 8, tueHours: 8, wedHours: 8, thuHours: 8, friHours: 8, satHours: 8, sunHours: 0, hoursPerDay: 8, fullTimeHours: 48, timezone: cu.org.timezone || 'Asia/Kolkata', isActive: true }, schedules)) added.push('a 6-day schedule');

  const structures = await names(orgId, 'SalaryStructure');
  if (await ensure(cu, 'SalaryStructure', 'Standard (India)', { structureType: 'Employee', basicPct: 50, hraPct: 40, applyPf: true, applyEsi: true, applyPt: true, applyTds: true, overtimeRate: 2, payslipTemplate: 'Detailed', isActive: true }, structures)) {
    const [s] = (await rawRecords(orgId, 'SalaryStructure', undefined, 5000)).filter((r) => r.name === 'Standard (India)');
    if (s) {
      await hrSave(cu, 'SalaryRule', null, { name: 'Conveyance Allowance', structure: s.id, code: 'CONVEYANCE', sequence: 30, category: 'Earning', amountType: 'Fixed Amount', amount: 1600, partOfWage: true, showOnPayslip: true, isActive: true });    }
    added.push('a salary structure');
  }
  await ensure(cu, 'SalaryStructure', 'Interns (stipend)', { structureType: 'Intern', basicPct: 100, hraPct: 0, applyPf: false, applyEsi: false, applyPt: true, applyTds: false, overtimeRate: 1, payslipTemplate: 'Compact', isActive: true }, structures);

  const types = await names(orgId, 'LeaveType');
  for (const t of LEAVE_TYPES) {
    const { workEntryType, ...rest } = t;
    if (await ensure(cu, 'LeaveType', t.name, { ...rest, isActive: true, allowAllocationRequests: t.code === 'EL', workEntryType: wet.get(workEntryType) }, types)) added.push(t.name);
  }

  const plans = await names(orgId, 'ActivityPlan');
  for (const p of PLANS) {
    if (plans.has(p.name.toLowerCase())) continue;
    const { id } = await hrSave(cu, 'ActivityPlan', null, { name: p.name, planType: p.planType, isActive: true });
    let seq = 10;
    for (const [activityType, responsible, dueAfterDays, title] of p.steps) {
      await hrSave(cu, 'ActivityPlanStep', null, { name: title, plan: id, sequence: seq, activityType, responsible, dueAfterDays });
      seq += 10;
    }
    added.push(p.name);
  }

  if (
    await ensure(
      cu,
      'AppraisalTemplate',
      'Company appraisal',
      {
        employeeQuestions: 'What did you achieve this period?\nWhat went less well, and what would you change?\nWhich skills do you want to grow next?',
        managerQuestions: 'What were the main achievements?\nWhere should they improve?\nAre they ready for more responsibility?',
        managerFeedbackQuestions: 'What does your manager do that helps you most?\nWhat could your manager do differently?',
        peerQuestions: 'What does this person do well?\nWhat could they do better?\nHow is it to work with them?',
        isActive: true,
      },
      await names(orgId, 'AppraisalTemplate'),
    )
  )
    added.push('an appraisal template');

  const skillTypes = await names(orgId, 'SkillType');
  if (await ensure(cu, 'SkillType', 'Languages', { skills: 'English\nHindi\nTamil\nTelugu\nKannada\nMarathi\nBengali', levels: 'Basic\nConversational\nFluent\nNative' }, skillTypes)) added.push('language skills');
  if (await ensure(cu, 'SkillType', 'Soft skills', { skills: 'Communication\nCustomer handling\nTeamwork\nTime management\nLeadership', levels: 'Beginner\nIntermediate\nAdvanced\nExpert' }, skillTypes)) added.push('soft skills');
  return { added };
}
