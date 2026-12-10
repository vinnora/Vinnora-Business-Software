/**
 * Predicted win chance for enquiries, learnt from the workspace's own history: enquiries that were
 * converted against those marked Not Interested. A naive Bayes model over source, industry, state,
 * country, expected value band, team and which contact details were given, with add-one smoothing so
 * rare values don't swing the result. Needs 5 of each outcome; until then the chance is left blank.
 * Retrained at most every 10 minutes per workspace. Server-only.
 */
import { sql } from 'drizzle-orm';
import { records } from '@/lib/db/schema';
import { num, rawRecords, str } from '@/lib/finance/system';

type Values = Record<string, unknown>;

const MIN_EACH = 5;
const TTL_MS = 10 * 60_000;

interface Model {
  won: number;
  lost: number;
  /** feature group → value → [won, lost] */
  counts: Map<string, Map<string, [number, number]>>;
}

const filled = (v: unknown) => (v !== undefined && v !== null && String(v).trim() !== '' ? 'yes' : 'no');

function valueBand(v: unknown) {
  const n = num(v);
  if (n <= 0) return 'none';
  if (n < 50_000) return '<50k';
  if (n < 2_00_000) return '<2L';
  if (n < 10_00_000) return '<10L';
  return '10L+';
}

/** What the model looks at, as group → value. */
export function features(e: Values): Record<string, string> {
  return {
    source: str(e.source) || '-',
    industry: str(e.industry) || '-',
    state: str(e.state) || '-',
    country: (str(e.country) || 'India').toLowerCase(),
    value: valueBand(e.expectedValue),
    team: str(e.team) || '-',
    email: filled(e.email),
    mobile: filled(e.mobile),
    designation: filled(e.designation),
  };
}

export function train(rows: Values[]): Model | null {
  const model: Model = { won: 0, lost: 0, counts: new Map() };
  for (const r of rows) {
    const won = r.status === 'Converted' || r.isConverted === true;
    if (won) model.won++;
    else model.lost++;
    for (const [g, v] of Object.entries(features(r))) {
      const group = model.counts.get(g) ?? new Map<string, [number, number]>();
      const c = group.get(v) ?? [0, 0];
      c[won ? 0 : 1]++;
      group.set(v, c);
      model.counts.set(g, group);
    }
  }
  return model.won >= MIN_EACH && model.lost >= MIN_EACH ? model : null;
}

/** Chance in percent (0–100, whole number). */
export function predict(model: Model, e: Values): number {
  let logOdds = Math.log(model.won / model.lost);
  for (const [g, v] of Object.entries(features(e))) {
    const group = model.counts.get(g);
    const size = (group?.size ?? 0) + 1;
    const [w, l] = group?.get(v) ?? [0, 0];
    logOdds += Math.log((w + 1) / (model.won + size)) - Math.log((l + 1) / (model.lost + size));
  }
  const p = 1 / (1 + Math.exp(-logOdds));
  return Math.round(Math.min(0.99, Math.max(0.01, p)) * 100);
}

const cache = new Map<string, { at: number; model: Model | null }>();

/** An enquiry was won or lost: learn again on the next prediction. */
export const forgetModel = (orgId: string) => void cache.delete(orgId);

export async function modelFor(orgId: string): Promise<Model | null> {
  const hit = cache.get(orgId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.model;
  const rows = await rawRecords(orgId, 'Enquiry', sql`${records.data}->>'status' in ('Converted', 'Not Interested')`, 20000);
  const model = train(rows.map((r) => r.data));
  cache.set(orgId, { at: Date.now(), model });
  return model;
}

/** Null until there is enough history. */
export async function predictWinChance(orgId: string, e: Values): Promise<number | null> {
  if (e.status === 'Converted') return 100;
  if (e.status === 'Not Interested') return 0;
  const model = await modelFor(orgId);
  return model ? predict(model, e) : null;
}

/** What drives the chance up or down most for this enquiry, for the record page. */
export async function explainWinChance(orgId: string, e: Values): Promise<{ label: string; effect: number }[]> {
  const model = await modelFor(orgId);
  if (!model) return [];
  return Object.entries(features(e))
    .map(([g, v]) => {
      const group = model.counts.get(g);
      const size = (group?.size ?? 0) + 1;
      const [w, l] = group?.get(v) ?? [0, 0];
      return { label: `${g}: ${v}`, effect: Math.log((w + 1) / (model.won + size)) - Math.log((l + 1) / (model.lost + size)) };
    })
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))
    .slice(0, 3);
}
