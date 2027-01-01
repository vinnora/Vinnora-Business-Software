/**
 * Save rules of the service features, called from src/lib/crm/hooks.ts: tickets (assignment, SLA,
 * stage messages), tasks (stages, dependencies, repeats), timesheets (locks, rounding), shifts
 * (open, clashes), booking types and bookings, the check-in timer, and new projects' stages.
 */
import { attempt } from '@/lib/db';
import type { ObjectDef } from '@/lib/metadata/describe';
import { isId, str, type CU } from '@/lib/finance/system';
import type { Values } from './common';

export const SERVICE_RULES = new Set(['Ticket', 'ProjectTask', 'Project', 'Timesheet', 'Shift', 'AppointmentType', 'Appointment', 'Attendance', 'CannedResponse', 'ProjectStage', 'HelpdeskAgent', 'AppointmentHost', 'ChatbotStep']);

export async function serviceBeforeSave(cu: CU, obj: ObjectDef, id: string | null, next: Values, isNew: boolean, errors: Record<string, string>, before: Values | null) {
  switch (obj.apiName) {
    case 'Ticket':
      return (await import('./helpdesk')).ticketBeforeSave(cu, id, next, isNew, before);
    case 'ProjectTask':
      return (await import('./projects')).taskBeforeSave(cu, id, next, isNew, before, errors);
    case 'Timesheet':
      return (await import('./timesheets')).timesheetBeforeSave(cu, next, isNew, before, errors);
    case 'Shift':
      return (await import('./planning')).shiftBeforeSave(cu, id, next);
    case 'AppointmentType':
      return (await import('./appointments')).appointmentTypeBeforeSave(cu, id, next, errors);
    case 'Appointment':
      return (await import('./appointments')).appointmentBeforeSave(next, before);
    case 'CannedResponse': {
      const k = str(next.name).replace(/^:/, '').toLowerCase();
      if (!/^[\w-]{1,40}$/.test(k)) errors.name ||= 'One word: letters, numbers, - or _ (typed after a colon, e.g. :thanks)';
      else next.name = k;
      return;
    }
    case 'ProjectStage':
      if (next.isDone === true) next.folded ??= false;
      return;
    case 'ChatbotStep':
      // "20. Question: Sales or support?" unless named otherwise.
      if (!str(next.name)) next.name = `${str(next.sequence) || '–'}. ${str(next.stepType) || 'Step'}${str(next.message) ? `: ${str(next.message)}` : ''}`.slice(0, 80);
      return;
    case 'HelpdeskAgent':
    case 'AppointmentHost':
      // Named after the person unless named otherwise.
      if (!str(next.name) && isId(next.user)) {
        const { usersById } = await import('./common');
        next.name = (await usersById(cu.org.id, [next.user])).get(str(next.user))?.name ?? '';
      }
      return;
  }
}

export async function serviceAfterSave(cu: CU, obj: ObjectDef, id: string, saved: Values, isNew: boolean, before: Values | null) {
  switch (obj.apiName) {
    case 'Ticket':
      return (await import('./helpdesk')).ticketAfterSave(cu, id, saved, isNew, before);
    case 'ProjectTask':
      return (await import('./projects')).taskAfterSave(cu, id, saved, isNew, before);
    case 'Project':
      if (isNew) await (await import('./projects')).ensureStages(cu, id);
      return;
    case 'Appointment':
      return (await import('./appointments')).appointmentAfterSave(cu, id, saved, isNew, before);
    case 'Attendance':
      if (isId(saved.employee)) {
        const { attendanceTimer } = await import('./timesheets');
        await attempt('[check-in timer]', () => attendanceTimer(cu, saved, before));
      }
      return;
  }
}
