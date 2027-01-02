/** Campaign numbers as a spreadsheet (CSV): sent, delivered, opened, clicked, leads, orders, revenue. */
import { audit } from '@/lib/audit/log';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { campaignsCsv } from '@/lib/marketing/stats';
import { resultsCsv } from '@/lib/marketing/surveys';
import { recordFor } from '@/lib/data/record-guard';
import { istDay } from '@/lib/india';

const OBJECTS = ['EmailCampaign', 'SmsCampaign', 'WhatsappCampaign'] as const;

export async function GET(req: Request) {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'exportReports')) return new Response("You don't have permission to export data", { status: 403 });
  const q = new URL(req.url).searchParams;
  const survey = q.get('survey');
  const day = istDay();
  if (survey) {
    if (!objectAccess(cu, 'SurveyResponse').read || !(await recordFor(cu, 'Survey', survey))) return new Response('Not found', { status: 404 });
    const body = await resultsCsv(cu.org.id, survey);
    await logged(cu, 'SurveyResponse', 'survey answers', body, { survey });
    return csv(body, `survey-answers-${day}.csv`);
  }
  const object = OBJECTS.find((o) => o === q.get('object'));
  if (!object || !objectAccess(cu, object).read) return new Response('Not found', { status: 404 });
  const body = await campaignsCsv(cu.org.id, object);
  await logged(cu, object, `${object.replace(/Campaign$/, '').replace('Whatsapp', 'WhatsApp')} campaign numbers`, body);
  return csv(body, `${object.replace(/Campaign$/, '').toLowerCase()}-campaigns-${day}.csv`);
}

/** Audit trail: one export, with the row count (lines less the header). */
async function logged(cu: Awaited<ReturnType<typeof requireUser>>, object: string, what: string, body: string, extra?: Record<string, unknown>) {
  const rows = Math.max(0, body.split('\n').filter((l) => l.trim()).length - 1);
  await audit(cu, { category: 'data', action: 'records.exported', summary: `Exported ${what} (${rows} row${rows === 1 ? '' : 's'}) to CSV`, details: { object, rows, format: 'csv', ...extra } });
}

const csv = (body: string, name: string) => new Response(`﻿${body}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } });
