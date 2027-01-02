/**
 * A public survey: POST { answers } submits a response; GET is what a live session shows now;
 * POST { live: { session, question, answer } } answers the live question.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { publicLimit } from '@/lib/ops/rate-limit';
import { checkAnswers, liveAnswer, liveState, questionsOf, saveResponse, surveyByToken, surveyOpen, type Answers } from '@/lib/marketing/surveys';

const H = { 'Cache-Control': 'no-store' };

export async function GET(_req: NextRequest, ctx: RouteContext<'/api/survey/[token]'>) {
  const hit = await surveyByToken((await ctx.params).token);
  if (!hit) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: H });
  return NextResponse.json(await liveState(hit.orgId, hit.s), { headers: H });
}

export async function POST(req: NextRequest, ctx: RouteContext<'/api/survey/[token]'>) {
  const hit = await surveyByToken((await ctx.params).token);
  if (!hit) return NextResponse.json({ ok: false, error: 'This survey is not available' }, { status: 404, headers: H });
  const body = (await req.json().catch(() => ({}))) as { answers?: Answers; live?: { session?: string; question?: string; answer?: string | string[] } };
  if (body.live) {
    // A whole room answers from one connection.
    const wait = await publicLimit('live', hit.orgId, { perIp: 1000, perWorkspace: 50_000 });
    if (wait) return NextResponse.json({ ok: false, error: wait }, { status: 429, headers: H });
    const r = await liveAnswer(hit.orgId, hit.s, String(body.live.session ?? ''), String(body.live.question ?? ''), body.live.answer ?? '');
    return NextResponse.json(r, { headers: H });
  }
  if (!surveyOpen(hit.s)) return NextResponse.json({ ok: false, error: 'This survey is closed' }, { headers: H });
  const qs = await questionsOf(hit.orgId, hit.s.id);
  const raw = body.answers && typeof body.answers === 'object' ? body.answers : {};
  const checked = checkAnswers(qs, raw);
  if (checked.error) return NextResponse.json({ ok: false, error: checked.error }, { headers: H });
  if (!Object.keys(checked.answers).length) return NextResponse.json({ ok: false, error: 'Answer at least one question' }, { headers: H });
  const wait = await publicLimit('survey', hit.orgId, { perIp: 60, perWorkspace: 5000 });
  if (wait) return NextResponse.json({ ok: false, error: wait }, { status: 429, headers: H });
  const r = await saveResponse(hit.orgId, hit.s, checked.answers);
  return NextResponse.json(r.ok ? { ok: true, message: r.message } : r, { headers: H });
}
