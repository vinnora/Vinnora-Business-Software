/**
 * Leads from other tools: Facebook / Instagram / LinkedIn lead forms (through Zapier, Make or the
 * network's webhook), event registrations, support tickets from a helpdesk, chat tools. POST JSON:
 *
 *   { "firstName", "lastName" | "name", "company", "email", "mobile" | "phone", "source", "message",
 *     "requirement", "city", "state", "country", "industry", "expectedValue", "campaign" }
 *
 * or an array of them (up to 100). "source" is one of the enquiry sources (Facebook, LinkedIn, Event,
 * Support Ticket…); anything else is stored as Other. A person who is already an open enquiry or a
 * contact is logged on that record instead of becoming a duplicate. The address is on Settings → Sales.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { RecordError } from '@/lib/data/records';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { adminContext, num, str } from '@/lib/finance/system';
import { receiveLead, type LeadInput } from '@/lib/sales/inbound';

const MAX = 100;

function toLead(r: Record<string, unknown>): LeadInput {
  const full = str(r.name ?? r.full_name ?? r.fullName);
  const [first, ...rest] = full.split(/\s+/);
  return {
    firstName: str(r.firstName ?? r.first_name) || (rest.length ? first : undefined),
    lastName: str(r.lastName ?? r.last_name) || (rest.length ? rest.join(' ') : first) || undefined,
    company: str(r.company ?? r.company_name) || undefined,
    email: str(r.email) || undefined,
    mobile: str(r.mobile ?? r.phone ?? r.phone_number) || undefined,
    designation: str(r.designation ?? r.job_title) || undefined,
    source: str(r.source) || undefined,
    city: str(r.city) || undefined,
    state: str(r.state) || undefined,
    country: str(r.country) || undefined,
    industry: str(r.industry) || undefined,
    requirement: str(r.requirement) || undefined,
    message: [str(r.message ?? r.comments ?? r.description), str(r.campaign) && `Campaign: ${str(r.campaign)}`].filter(Boolean).join('\n') || undefined,
    expectedValue: r.expectedValue !== undefined ? num(r.expectedValue) : undefined,
  };
}

export async function POST(req: NextRequest, ctx: RouteContext<'/api/inbound/leads/[token]'>) {
  const orgId = openInboundToken((await ctx.params).token, 'leads');
  const admin = orgId ? await adminContext(orgId) : null;
  if (!admin) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Send JSON' }, { status: 400 });
  }
  const list = (Array.isArray(body) ? body : [body]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').slice(0, MAX);
  if (!list.length) return NextResponse.json({ error: 'No leads in the request' }, { status: 400 });
  const results = [];
  for (const r of list) {
    const lead = toLead(r);
    if (!lead.email && !lead.mobile && !lead.lastName) {
      results.push({ error: 'A lead needs a name, email or mobile' });
      continue;
    }
    try {
      results.push(await receiveLead(admin, lead));
    } catch (e) {
      if (!(e instanceof RecordError)) throw e;
      results.push({ error: e.message, fields: e.fieldErrors });
    }
  }
  return NextResponse.json({ ok: true, results });
}
