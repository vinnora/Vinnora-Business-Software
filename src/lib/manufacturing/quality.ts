/**
 * Quality management for the shop floor and the quality team: teams that own checks and alerts,
 * check types (a photo must be attached to pass a picture check; a worksheet's questions must be
 * answered), worksheet answers that pass or fail the check, and the statistics of the quality
 * dashboard. Server-only.
 */
import { and, eq, like } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { recordFiles } from '@/lib/db/schema';
import { isId, isoDay, num, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import { addDays, type Values } from '@/lib/inventory/stock';

/* ------------------------------------------------------------------ */
/* Worksheets                                                          */
/* ------------------------------------------------------------------ */

export interface Question {
  key: string;
  text: string;
  kind: 'yes/no' | 'number' | 'text';
  min?: number;
  max?: number;
}

/** “Torque in Nm [number 40-45]” → { text: 'Torque in Nm', kind: 'number', min: 40, max: 45 }. */
export function parseWorksheet(src: unknown): Question[] {
  return str(src)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 40)
    .map((l, i) => {
      const m = /\[(yes\/no|yes|number|text)(?:\s+(-?\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(-?\d+(?:\.\d+)?))?\]\s*$/i.exec(l);
      const text = (m ? l.slice(0, m.index) : l).trim().slice(0, 200);
      const kind: Question['kind'] = !m ? 'yes/no' : m[1].toLowerCase().startsWith('yes') ? 'yes/no' : (m[1].toLowerCase() as 'number' | 'text');
      return { key: `q${i + 1}`, text, kind, min: m?.[2] !== undefined ? Number(m[2]) : undefined, max: m?.[3] !== undefined ? Number(m[3]) : undefined };
    })
    .filter((q) => q.text);
}

/** Checks the answers: a “no”, a number out of range or a missing answer fails (missing text answers don't). */
export function gradeWorksheet(qs: Question[], answers: Record<string, unknown>): { pass: boolean; problems: string[]; lines: string[] } {
  const problems: string[] = [];
  const lines: string[] = [];
  for (const q of qs) {
    const raw = str(answers[q.key]).trim();
    lines.push(`${q.text}: ${raw || '—'}`);
    if (q.kind === 'text') continue;
    if (!raw) {
      problems.push(`${q.text}: not answered`);
      continue;
    }
    if (q.kind === 'yes/no' && !/^(yes|y|ok|pass)$/i.test(raw)) problems.push(`${q.text}: ${raw}`);
    if (q.kind === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) problems.push(`${q.text}: not a number`);
      else if ((q.min !== undefined && n < q.min) || (q.max !== undefined && n > q.max)) problems.push(`${q.text}: ${n} outside ${q.min ?? '…'}–${q.max ?? '…'}`);
    }
  }
  return { pass: problems.length === 0, problems, lines };
}

/* ------------------------------------------------------------------ */
/* Checks and teams                                                    */
/* ------------------------------------------------------------------ */

/** The team for a check or alert: the control point's, else the one for the product's category. */
export async function teamFor(orgId: string, v: Values): Promise<string | null> {
  const point = isId(v.qualityPoint) ? await rawRecord(orgId, 'QualityPoint', v.qualityPoint) : null;
  if (isId(point?.data.team)) return str(point!.data.team);
  if (isId(v.qualityCheck)) {
    const c = await rawRecord(orgId, 'QualityCheck', v.qualityCheck);
    if (isId(c?.data.team)) return str(c!.data.team);
  }
  const product = isId(v.product) ? await rawRecord(orgId, 'Product', v.product) : null;
  const teams = (await rawRecords(orgId, 'QualityTeam', undefined, 100)).filter((t) => t.data.isActive !== false);
  return (product && teams.find((t) => str(t.data.productCategory) && t.data.productCategory === product.data.category)?.id) || (teams.length === 1 ? teams[0].id : null);
}

/** What a check copies from its control point. */
export const pointFields = (p: RawRecord) => ({ team: p.data.team, testType: p.data.testType || 'Pass / Fail', worksheet: p.data.worksheet });

export async function hasPhoto(orgId: string, recordId: string | null) {
  if (!recordId) return false;
  const db = await getDb();
  const [f] = await db.select({ id: recordFiles.id }).from(recordFiles).where(and(eq(recordFiles.orgId, orgId), eq(recordFiles.recordId, recordId), like(recordFiles.contentType, 'image/%'))).limit(1);
  return Boolean(f);
}

const PASSING = ['Pass', 'Pass with Deviation'];

export async function checkBeforeSave(cu: CU, id: string | null, next: Values, isNew: boolean, before: Values | null, errors: Record<string, string>) {
  const orgId = cu.org.id;
  if (isNew && isId(next.qualityPoint)) {
    const p = await rawRecord(orgId, 'QualityPoint', next.qualityPoint);
    if (p) for (const [k, v] of Object.entries(pointFields(p))) if ((next[k] === undefined || next[k] === null || next[k] === '') && v) next[k] = v;
  }
  if (isNew && !isId(next.team)) next.team = (await teamFor(orgId, next)) ?? undefined;
  const passing = PASSING.includes(str(next.result)) && !PASSING.includes(str(before?.result));
  if (!passing) return;
  if (next.testType === 'Take a Picture' && !(await hasPhoto(orgId, id))) errors.result ||= 'Attach a photo to the check before passing it';
  if (next.testType === 'Worksheet' && parseWorksheet(next.worksheet).length && !str(next.worksheetAnswers)) errors.result ||= 'Fill in the worksheet before passing the check';
}

/** Saves worksheet answers; the check passes or fails by them. */
export async function answerWorksheet(cu: CU, checkId: string, answers: Record<string, unknown>): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const c = await rawRecord(cu.org.id, 'QualityCheck', checkId);
  if (!c) return { ok: false, error: 'Check not found' };
  const qs = parseWorksheet(c.data.worksheet);
  if (!qs.length) return { ok: false, error: 'This check has no worksheet' };
  const g = gradeWorksheet(qs, answers);
  const { saveRecord } = await import('@/lib/data/records');
  await saveRecord(cu, 'QualityCheck', checkId, { worksheetAnswers: g.lines.join('\n'), result: g.pass ? 'Pass' : 'Fail', defectsFound: g.problems.length || undefined, measurements: [str(c.data.measurements), g.problems.length ? `Problems: ${g.problems.join('; ')}` : ''].filter(Boolean).join('\n') || undefined }, { quiet: true, skipDuplicateCheck: true });
  return { ok: true, message: g.pass ? 'Worksheet passed' : `Failed: ${g.problems.join('; ')}` };
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export interface TeamStats {
  team: RawRecord | null;
  checks: number;
  pending: number;
  passed: number;
  failed: number;
  alertsOpen: number;
  alertsClosed: number;
}

export async function qualityStats(orgId: string, days = 90) {
  const since = addDays(isoDay(), -days);
  const [teams, checks, alerts, products] = await Promise.all([rawRecords(orgId, 'QualityTeam', undefined, 200), rawRecords(orgId, 'QualityCheck', undefined, 20000), rawRecords(orgId, 'QualityAlert', undefined, 20000), rawRecords(orgId, 'Product', undefined, 20000)]);
  const recentChecks = checks.filter((c) => str(c.data.checkDate) >= since || c.data.result === 'Pending');
  const recentAlerts = alerts;
  const teamRow = (t: RawRecord | null): TeamStats => {
    const mine = recentChecks.filter((c) => (t ? c.data.team === t.id : !isId(c.data.team)));
    const al = recentAlerts.filter((a) => (t ? a.data.team === t.id : !isId(a.data.team)));
    return {
      team: t,
      checks: mine.length,
      pending: mine.filter((c) => c.data.result === 'Pending').length,
      passed: mine.filter((c) => PASSING.includes(str(c.data.result))).length,
      failed: mine.filter((c) => c.data.result === 'Fail').length,
      alertsOpen: al.filter((a) => a.data.stage !== 'Closed').length,
      alertsClosed: al.filter((a) => a.data.stage === 'Closed').length,
    };
  };
  const byTeam = [...teams.filter((t) => t.data.isActive !== false).map(teamRow), teamRow(null)].filter((r) => r.team || r.checks || r.alertsOpen);
  const count = (rows: RawRecord[], key: string) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(str(r.data[key]) || 'Not set', (m.get(str(r.data[key]) || 'Not set') ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const names = new Map(products.map((p) => [p.id, p.name]));
  const failsByProduct = new Map<string, { checks: number; fails: number }>();
  for (const c of recentChecks) {
    if (c.data.result === 'Pending') continue;
    const k = names.get(str(c.data.product)) ?? 'Other';
    const r = failsByProduct.get(k) ?? { checks: 0, fails: 0 };
    r.checks++;
    if (c.data.result === 'Fail') r.fails++;
    failsByProduct.set(k, r);
  }
  const done = recentChecks.filter((c) => c.data.result !== 'Pending');
  return {
    since,
    byTeam,
    totals: { checks: recentChecks.length, pending: recentChecks.filter((c) => c.data.result === 'Pending').length, failRate: done.length ? Math.round((done.filter((c) => c.data.result === 'Fail').length / done.length) * 1000) / 10 : 0 },
    byResult: count(recentChecks, 'result'),
    byType: count(recentChecks, 'testType'),
    alertsByStage: count(recentAlerts, 'stage'),
    alertsBySeverity: count(recentAlerts, 'severity'),
    rootCauses: count(recentAlerts.filter((a) => str(a.data.rootCause)), 'rootCause'),
    worstProducts: [...failsByProduct.entries()].filter(([, r]) => r.fails > 0).sort((a, b) => b[1].fails / b[1].checks - a[1].fails / a[1].checks).slice(0, 10),
    measured: recentChecks.filter((c) => c.data.measuredValue !== undefined && c.data.measuredValue !== null && c.data.measuredValue !== '').map((c) => ({ check: c, value: num(c.data.measuredValue), min: c.data.normMin, max: c.data.normMax })),
  };
}
