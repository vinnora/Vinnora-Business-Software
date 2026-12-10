/**
 * Marketing rules run when records are saved (see src/lib/crm/hooks.ts): tracked links get a short
 * code, surveys a public link, WhatsApp accounts a webhook verify token; sending addresses must be
 * the workspace's own; recipient filters must be readable; subscribers are tidied; and a new enquiry
 * is tied to the campaign and link it came through. Server-only.
 */
import { randomBytes } from 'node:crypto';
import type { ObjectDef } from '@/lib/metadata/describe';
import { AUDIENCE_OBJECTS } from '@/lib/metadata/marketing-objects';
import { str, type CU } from '@/lib/finance/system';
import { EMAIL_RE, mkt, originFor, shortCode, type Values } from './common';

export const MARKETING_RULES = new Set(['MarketingLink', 'WhatsappAccount', 'Survey', 'MailingContact', 'MarketingFilter', 'EmailCampaign', 'Enquiry']);

export async function marketingBeforeSave(cu: CU, obj: ObjectDef, next: Values, errors: Record<string, string>) {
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
      }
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
    await attributeEnquiry(cu.org.id, id).catch((e) => console.error('[marketing] attribution', e));
  }
}
