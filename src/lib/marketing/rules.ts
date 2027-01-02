/**
 * Marketing rules run when records are saved (see src/lib/crm/hooks.ts): tracked links get a short
 * code, surveys a public link, WhatsApp accounts a webhook verify token; sending addresses must be
 * the workspace's own; recipient filters must be readable; subscribers are tidied; and a new enquiry
 * is tied to the campaign and link it came through. Server-only.
 */
import { attempt } from '@/lib/db';
import { randomBytes } from 'node:crypto';
import type { ObjectDef } from '@/lib/metadata/describe';
import { AUDIENCE_OBJECTS } from '@/lib/metadata/marketing-objects';
import { hasSystemPermission } from '@/lib/auth/current';
import { str, type CU } from '@/lib/finance/system';
import { parseConditions } from './audience';
import { filterPathProblem, formulaProblem, mergeProblem, stepFieldProblem } from './privacy';
import { EMAIL_RE, mkt, originFor, shortCode, type Values } from './common';

export const MARKETING_RULES = new Set(['MarketingLink', 'WhatsappAccount', 'Survey', 'MailingContact', 'MarketingFilter', 'EmailCampaign', 'SmsCampaign', 'WhatsappCampaign', 'WhatsappTemplate', 'MarketingJourney', 'JourneyStep', 'Enquiry']);

/** Statuses the scheduler sends from: setting one is sending. */
const SENDS: Record<string, string[]> = { EmailCampaign: ['Scheduled', 'Sending'], SmsCampaign: ['Scheduled', 'Sending'], WhatsappCampaign: ['Scheduled', 'Sending'], MarketingJourney: ['Active'] };

/** Text fields that are filled in for each person ({{field}}). */
const MERGED: Record<string, string[]> = { EmailCampaign: ['subject', 'previewText', 'body', 'blocks'], SmsCampaign: ['message'], WhatsappCampaign: ['message'] };

export async function marketingBeforeSave(cu: CU, obj: ObjectDef, next: Values, errors: Record<string, string>, before: Values | null = null) {
  const status = str(next.status);
  if (SENDS[obj.apiName]?.includes(status) && status !== str(before?.status) && !hasSystemPermission(cu, 'sendBulkEmail')) errors.status = 'You need the Send Bulk Email permission for this';
  for (const k of MERGED[obj.apiName] ?? []) {
    const why = await mergeProblem(cu, [next[k]]);
    if (why) errors[k] = why;
  }
  switch (obj.apiName) {
    case 'MarketingLink': {
      if (!str(next.code)) next.code = shortCode(7);
      else if (!/^[A-Za-z0-9]{4,12}$/.test(str(next.code))) errors.code = 'Use 4 to 12 letters and digits';
      if (str(next.targetUrl) && !/^https?:\/\//i.test(str(next.targetUrl))) errors.targetUrl = 'Start the address with https://';
      return;
    }
    case 'WhatsappAccount':
      if (!str(next.verifyToken)) next.verifyToken = randomBytes(12).toString('hex');
      return;
    case 'Survey': {
      if (!/^[A-Za-z0-9]{8,32}$/.test(str(next.publicToken))) {
        const { newToken } = await import('./surveys');
        next.publicToken = newToken();
      }
      const link = `${await originFor(cu.org.id)}/s/${str(next.publicToken)}`;
      if (obj.byApi.surveyUrl && str(next.surveyUrl) !== link) next.surveyUrl = link;
      return;
    }
    case 'MailingContact':
      if (str(next.email)) {
        next.email = str(next.email).toLowerCase();
        if (!EMAIL_RE.test(str(next.email))) errors.email = 'Enter a valid email';
      }
      if (!str(next.email) && !str(next.mobile)) errors.email = 'Enter an email or a mobile';
      if (!str(next.name)) next.name = str(next.email) || str(next.mobile);
      if (next.optedOut === true && !next.optedOutAt) next.optedOutAt = new Date().toISOString();
      if (next.optedOut !== true && next.optedOutAt) next.optedOutAt = null;
      return;
    case 'MarketingFilter': {
      const api = str(next.targetObject) || 'Contact';
      if (!(AUDIENCE_OBJECTS as readonly string[]).includes(api)) errors.targetObject = `Choose one of: ${AUDIENCE_OBJECTS.join(', ')}`;
      if (str(next.conditions)) {
        try {
          if (!Array.isArray(JSON.parse(str(next.conditions)))) throw new Error();
        } catch {
          errors.conditions = 'Edit the conditions with the filter editor on the Audience page';
        }
        for (const c of parseConditions(next.conditions)) {
          const why = await filterPathProblem(cu.org.id, api, c.field, cu);
          if (why) errors.conditions = why;
        }
      }
      return;
    }
    case 'JourneyStep': {
      if (str(next.action) === 'Update Record') {
        const why = str(next.updateField) ? await stepFieldProblem(cu, str(next.updateField)) : 'Say which field to update';
        if (why) errors.updateField = why;
      }
      for (const k of ['condition', 'updateValue']) {
        const why = await formulaProblem(cu, next[k]);
        if (why) errors[k] = why;
      }
      return;
    }
    case 'WhatsappTemplate': {
      // "1=name": the part after = is a field of the person, unless it is fixed text.
      const specs = str(next.variables).split('\n').map((l) => l.slice(l.indexOf('=') + 1).trim()).filter((s) => s && !s.startsWith('text:'));
      const why = await mergeProblem(cu, specs.map((s) => `{{${s}}}`));
      if (why) errors.variables = why;
      return;
    }
    case 'EmailCampaign': {
      const from = str(next.fromEmail).toLowerCase();
      if (from && !(mkt(cu.org.settings).aliases ?? []).some((a) => a.email.toLowerCase() === from)) errors.fromEmail = 'Add this address in Settings → Marketing → Sending addresses first';
      return;
    }
  }
}

export async function marketingAfterSave(cu: CU, obj: ObjectDef, id: string, _saved: Values, isNew: boolean) {
  if (obj.apiName === 'Enquiry' && isNew) {
    const { attributeEnquiry } = await import('./tracking');
    await attempt('[marketing] attribution', () => attributeEnquiry(cu.org.id, id));
  }
}
