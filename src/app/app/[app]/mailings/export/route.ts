/** Campaign numbers as a spreadsheet (CSV): sent, delivered, opened, clicked, leads, orders, revenue. */
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { campaignsCsv } from '@/lib/marketing/stats';
import { resultsCsv } from '@/lib/marketing/surveys';
import { isId, rawRecord } from '@/lib/finance/system';

const OBJECTS = ['EmailCampaign', 'SmsCampaign', 'WhatsappCampaign'] as const;

export async function GET(req: Request) {
  const cu = await requireUser();
  const q = new URL(req.url).searchParams;
  const survey = q.get('survey');
  const day = new Date().toISOString().slice(0, 10);
  if (survey) {
    if (!isId(survey) || !objectAccess(cu, 'SurveyResponse').read || !(await rawRecord(cu.org.id, 'Survey', survey))) return new Response('Not found', { status: 404 });
    return csv(await resultsCsv(cu.org.id, survey), `survey-answers-${day}.csv`);
  }
  const object = OBJECTS.find((o) => o === q.get('object'));
  if (!object || !objectAccess(cu, object).read) return new Response('Not found', { status: 404 });
  return csv(await campaignsCsv(cu.org.id, object), `${object.replace(/Campaign$/, '').toLowerCase()}-campaigns-${day}.csv`);
}

const csv = (body: string, name: string) => new Response(`﻿${body}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' } });
