import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { PeopleSettingsForm } from '@/components/setup/people-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { inboundPath } from '@/lib/finance/capture/inbound';
import { orgToken } from '@/lib/hr/common';
import { PT_STATES } from '@/lib/hr/payroll';
import { STATE_NAMES } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'HR & Payroll' };

export default function PeopleSettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <People />
    </Suspense>
  );
}

/** Records that set up HR, payroll and recruitment, managed from their lists in the People app. */
const SETUP_OBJECTS: [string, string, string][] = [
  ['Department', 'Departments', 'The organisation chart: each department’s parent, head, HR officer and yearly payroll budget.'],
  ['WorkSchedule', 'Working Schedules', 'Hours per weekday and time zone: working days, leave in hours and overtime come from them.'],
  ['EmployeeContract', 'Contracts and Templates', 'Wage, structure, schedule and benefits; templates are what new hires’ contracts start from.'],
  ['SalaryStructure', 'Salary Structures', 'Basic and HRA split, PF / ESI / PT / TDS, overtime rate and extra rules by formula.'],
  ['WorkEntryType', 'Work Entry Types', 'How worked days, holidays, paid and unpaid leave and overtime show on payslips.'],
  ['LeaveType', 'Time Off Types', 'Approval (one or two levels), days / half days / hours, documents, allocation, colour and icon.'],
  ['AccrualPlan', 'Accrual Plans', 'Leave earned each month, quarter or year, with a cap.'],
  ['PublicHoliday', 'Public Holidays and Blocked Days', 'Holidays by department, and days no time off can be taken.'],
  ['ActivityPlan', 'Onboarding and Offboarding Plans', 'Activities for HR, the manager, the coach or the employee, due relative to the joining or leaving day.'],
  ['AppraisalTemplate', 'Appraisal Templates', 'Questions for the employee, the manager, feedback on the manager and 360° feedback, per department.'],
  ['SkillType', 'Skill Types', 'Skills and their levels.'],
  ['Course', 'Courses', 'Training that adds to the resume and lifts a skill when completed.'],
];

async function People() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/people');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const s = cu.org.settings?.hr ?? {};
  const origin = await siteOrigin();
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">People</h1>
        <p className="text-sm text-muted">Employees, time off, attendance, payroll and recruitment. Who sees salaries and appraisals is set on profiles (HR Manager sees everything in People).</p>
      </div>
      <section className="card">
        <h2 className="border-b border-line px-5 py-3 font-semibold">HR set-up</h2>
        <ul className="divide-y divide-line">
          {SETUP_OBJECTS.map(([api, label, what]) => (
            <li key={api} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2.5 text-sm">
              <Link href={`/app/people/${api}`} className="font-medium text-el hover:underline">
                {label}
              </Link>
              <span className="text-muted">{what}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="card p-5 text-sm">
        <h2 className="font-semibold">Applications by email</h2>
        <p className="text-muted">
          Point an inbound email service (SendGrid Inbound Parse, Mailgun, Postmark…) at this address and publish its alias, e.g. jobs@yourcompany.in. The job is taken from the subject; the attachment becomes the resume, and the candidate gets an
          automatic reply.
        </p>
        <code className="mt-2 block break-all rounded bg-gray-50 p-2 text-xs">{`${origin}${inboundPath(cu.org.id, 'jobs')}`}</code>
      </section>
      <PeopleSettingsForm
        initial={{ employeeEditing: s.employeeEditing === true, ptState: s.ptState ?? '', ptNone: s.ptNone ?? [], payDay: s.payDay ?? 0, kiosk: s.kiosk === true, careers: s.careers === true }}
        states={STATE_NAMES}
        withSlabs={PT_STATES}
        kioskUrl={`${origin}/hr/kiosk/${orgToken('kiosk', cu.org.id)}`}
        careersUrl={`${origin}/hr/careers/${orgToken('careers', cu.org.id)}`}
      />
    </div>
  );
}
