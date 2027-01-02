/**
 * The payroll assistant: questions about a pay run answered by Claude from the run's payslips, their
 * checks and the pay items (what changed, why someone's net pay moved, what to fix before approving).
 * Needs ANTHROPIC_API_KEY on the server. Server-only.
 */
import Anthropic from '@anthropic-ai/sdk';
import { num, rawRecord, rawRecords, str, type CU } from '@/lib/finance/system';
import { aiConfigured } from '@/lib/finance/capture/ai';
import { eqData } from '@/lib/inventory/stock';
import { within } from '@/lib/ops/rate-limit';
import { AiLimit, withAi } from '@/lib/ops/usage';
import { runSlips, slipValues } from './payroll';

const MODEL = 'claude-opus-5-5';
const HOURLY_QUESTIONS = 30;
let client: Anthropic | null = null;

const SYSTEM = `You help an Indian company's HR and payroll team check a monthly pay run before they approve it.
You get the run's payslips as data: each employee's paid days, earnings, deductions (PF, ESI, professional tax, TDS), net pay,
last month's net pay, and the automatic checks raised on the payslip.
Answer the question from this data only. Name the employees and payslip numbers you mean, give amounts in rupees,
and say plainly when the data does not answer the question. Keep it short: a few sentences or a short list.
You give guidance, not legal or tax advice: for statutory questions, say what the payslip shows and what to confirm.`;

export async function askPayroll(cu: CU, runId: string, question: string): Promise<{ ok: true; answer: string } | { ok: false; error: string }> {
  if (!aiConfigured()) return { ok: false, error: 'The assistant needs an AI key on the server (ANTHROPIC_API_KEY).' };
  const q = question.trim().slice(0, 2000);
  if (!q) return { ok: false, error: 'Type a question' };
  const orgId = cu.org.id;
  const run = await rawRecord(orgId, 'PayrollRun', runId);
  if (!run) return { ok: false, error: 'Payroll run not found' };
  if (!(await within(`assistant:${cu.user.id}`, HOURLY_QUESTIONS, 60))) return { ok: false, error: 'You have asked many questions this hour. Try again a little later.' };
  const rows: string[] = [];
  for (const s of (await runSlips(orgId, runId)).slice(0, 400)) {
    const v = await slipValues(cu, s);
    const emp = await rawRecord(orgId, 'Employee', s.data.employee);
    const prev = (await rawRecords(orgId, 'Payslip', eqData('employee', str(s.data.employee)), 24)).filter((p) => p.id !== s.id && p.data.status === 'Paid').sort((a, b) => b.name.localeCompare(a.name))[0];
    const pv = prev ? await slipValues(cu, prev) : null;
    const lines = (await rawRecords(orgId, 'PayslipLine', eqData('payslip', s.id), 200)).map((l) => `${str(l.data.code)} ${num(l.data.amount)}`).join(', ');
    rows.push(
      [
        `${s.name} ${emp?.name ?? ''} (${str(emp?.data.designation)})`,
        `status ${str(s.data.status)}${s.data.outdated === true ? ' (needs recomputing)' : ''}`,
        `paid days ${num(v.paidDays)}/${num(v.workingDays)}`,
        `gross ${num(v.gross)}, PF ${num(v.pfEmployee)}, ESI ${num(v.esiEmployee)}, PT ${num(v.professionalTax)}, TDS ${num(v.tds)}, other deductions ${num(v.otherDeductions)}, reimbursements ${num(v.reimbursements)}, net ${num(v.netPay)}`,
        pv ? `last paid net ${num(pv.netPay)}` : 'no earlier payslip',
        str(s.data.checks) ? `checks: ${str(s.data.checks).replace(/\n/g, '; ')}` : 'no checks raised',
        lines ? `lines: ${lines}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
    );
  }
  const context = `Pay run ${run.name}, ${str(run.data.periodStart)} to ${str(run.data.periodEnd)}, status ${str(run.data.status)}.\n${rows.length} payslips:\n${rows.join('\n')}`;
  try {
    const msg = await withAi(orgId, () => (client ??= new Anthropic({ maxRetries: 2, timeout: 120000 })).messages.create({
      model: MODEL,
      max_tokens: 4000,
      thinking: { type: 'adaptive' },
      system: SYSTEM,
      messages: [{ role: 'user', content: `${context}\n\nQuestion: ${q}` }],
    }));
    if (msg.stop_reason === 'refusal') return { ok: false, error: 'The assistant declined to answer that.' };
    const answer = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
    return answer ? { ok: true, answer } : { ok: false, error: 'No answer came back. Try rephrasing.' };
  } catch (e) {
    if (e instanceof AiLimit) return { ok: false, error: e.message };
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: 'The AI key on the server was not accepted. Check ANTHROPIC_API_KEY.' };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: 'The AI service is busy. Try again in a minute.' };
    if (e instanceof Anthropic.APIError) return { ok: false, error: `AI service error ${e.status ?? ''}` };
    throw e;
  }
}
