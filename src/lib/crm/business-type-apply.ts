/**
 * Apply "What do you sell?" to a workspace: deal stages (moving existing deals to the matching new
 * stage), units, HSN or SAC labels and the quotation payment / delivery presets. Values a preset does
 * not use are switched off, not deleted, so older records keep them. Safe to repeat. Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { automations, fields, listViews, objects, orgs, records, recordTypes, reports, type PicklistValue } from '@/lib/db/schema';
import { BUSINESS_PRESETS, type BusinessType } from './business-type';
import { isLostStage, isWonStage, STAGE_PROBABILITY } from './pipeline';

/** The preset's values first (active, in order), then any others switched off. */
function mergeValues(current: PicklistValue[] | undefined, preset: string[], def: string, dropKnown: (v: string) => boolean = () => false): PicklistValue[] {
  const old = new Map((current ?? []).map((v) => [v.value, v]));
  const strip = (v: PicklistValue): PicklistValue => {
    const rest = { ...v };
    delete rest.isDefault;
    delete rest.isActive;
    return rest;
  };
  const head = preset.map((value) => ({ ...strip(old.get(value) ?? { value }), value, ...(value === def ? { isDefault: true } : {}) }));
  const tail = (current ?? []).filter((v) => !preset.includes(v.value) && !dropKnown(v.value)).map((v) => ({ ...strip(v), isActive: false }));
  return [...head, ...tail];
}

/** Old stage → new stage, for stages the new pipeline doesn't have. Custom stages are left alone. */
export function stageMapping(oldValues: string[], type: BusinessType): Map<string, string> {
  const p = BUSINESS_PRESETS[type].stages;
  const next = [...p.open, ...p.won, ...p.lost];
  const oldOpen = oldValues.filter((v) => !isWonStage(v) && !isLostStage(v) && v in STAGE_PROBABILITY);
  const map = new Map<string, string>();
  for (const v of oldValues) {
    if (next.includes(v) || !(v in STAGE_PROBABILITY)) continue;
    if (isWonStage(v)) map.set(v, p.won[0]);
    else if (isLostStage(v)) map.set(v, p.lost[0]);
    else map.set(v, p.open[Math.min(oldOpen.indexOf(v), p.open.length - 1)] ?? p.open[0]);
  }
  return map;
}

export async function applyBusinessType(db: DB, orgId: string, type: BusinessType) {
  const preset = BUSINESS_PRESETS[type];
  const std = await db
    .select({ id: objects.id, apiName: objects.apiName })
    .from(objects)
    .where(and(eq(objects.orgId, orgId), eq(objects.isCustom, false)));
  const byApi = new Map(std.map((o) => [o.apiName, o.id]));
  if (!std.length) return;
  const list = await db
    .select()
    .from(fields)
    .where(
      and(
        eq(fields.orgId, orgId),
        inArray(
          fields.objectId,
          std.map((o) => o.id),
        ),
      ),
    );
  const field = (obj: string, api: string) => list.find((f) => f.objectId === byApi.get(obj) && f.apiName === api);
  const setField = (id: string, patch: Partial<typeof fields.$inferInsert>) => db.update(fields).set(patch).where(eq(fields.id, id));

  // Deal stages, and existing deals moved to the matching stage.
  const stage = field('Deal', 'stage');
  const dealId = byApi.get('Deal');
  if (stage && dealId && stage.type === 'picklist') {
    const oldValues = (stage.settings.values ?? []).map((v) => v.value);
    const order = [...preset.stages.open, ...preset.stages.won, ...preset.stages.lost];
    await setField(stage.id, { settings: { ...stage.settings, values: mergeValues(stage.settings.values, order, order[0], (v) => v in STAGE_PROBABILITY) } });
    for (const [from, to] of stageMapping(oldValues, type)) {
      const fromJson = JSON.stringify(from);
      const toJson = JSON.stringify(to);
      await db
        .update(records)
        .set({ data: sql`jsonb_set(${records.data}, '{stage}', to_jsonb(${to}::text))` })
        .where(and(eq(records.orgId, orgId), eq(records.objectId, dealId), sql`${records.data}->>'stage' = ${from}`));
      for (const [table, cols] of [
        [listViews, ['filters']],
        [reports, ['filters']],
        [automations, ['conditions', 'actions']],
      ] as const) {
        for (const col of cols) {
          const c = sql.identifier(col);
          await db.execute(
            sql`update ${table} set ${c} = replace(${c}::text, ${fromJson}, ${toJson})::jsonb where org_id = ${orgId} and object_id = ${dealId} and ${c}::text like ${`%${fromJson}%`}`,
          );
        }
      }
    }
    // Record types limited to old stages would hide the new ones: let them use every stage.
    await db
      .update(recordTypes)
      .set({ picklistValues: sql`${recordTypes.picklistValues} - 'stage'` })
      .where(eq(recordTypes.objectId, dealId));
  }

  // Units, HSN / SAC, product type.
  for (const f of list) {
    if (f.apiName === 'unit' && f.type === 'picklist') {
      await setField(f.id, { settings: { ...f.settings, values: mergeValues(f.settings.values, preset.units, preset.units[0]) } });
    }
    if (f.apiName === 'hsnCode') await setField(f.id, { label: preset.taxCode.label, helpText: preset.taxCode.help });
  }
  const productType = field('Product', 'productType');
  if (productType?.type === 'picklist') {
    const values = (productType.settings.values ?? []).map((v) => {
      const rest = { ...v };
      delete rest.isDefault;
      return { ...rest, ...(v.value === preset.productType ? { isDefault: true } : {}) };
    });
    await setField(productType.id, { settings: { ...productType.settings, values } });
  }

  // Quotation presets.
  const pay = field('Quotation', 'paymentTerms');
  if (pay?.type === 'picklist') await setField(pay.id, { settings: { ...pay.settings, values: mergeValues(pay.settings.values, preset.paymentTerms.values, preset.paymentTerms.default) } });
  const del = field('Quotation', 'deliveryTerms');
  if (del?.type === 'picklist')
    await setField(del.id, { label: preset.deliveryTerms.label, settings: { ...del.settings, values: mergeValues(del.settings.values, preset.deliveryTerms.values, preset.deliveryTerms.default) } });

  await db
    .update(orgs)
    .set({ settings: sql`coalesce(${orgs.settings}, '{}'::jsonb) || ${JSON.stringify({ businessType: type })}::jsonb` })
    .where(eq(orgs.id, orgId));
}
