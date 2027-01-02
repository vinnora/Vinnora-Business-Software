/**
 * Marketing additions to record pages. Buttons: design, test, send, schedule, stop, A/B versions,
 * copy, template and archive on email / SMS / WhatsApp campaigns; the builder of a journey or a
 * survey; publishing a social post; connecting accounts; sending a WhatsApp template to Meta;
 * WhatsApp (through the Business API) and SMS from contacts, enquiries, customers and documents; an
 * enquiry from a chat. Panels: a campaign's audience, delivery and revenue, A/B versions, and the
 * SMS length. Server components.
 */
import Link from 'next/link';
import { hasSystemPermission, type CurrentUser } from '@/lib/auth/current';
import { isPrintable } from '@/lib/crm/documents';
import { objectAccess } from '@/lib/data/access';
import type { RecordView } from '@/lib/data/records';
import { isId, rawRecords, str } from '@/lib/finance/system';
import { formatINR } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';
import { audiencePreview } from '@/lib/marketing/audience';
import { canMarket, mkt, recordSecret } from '@/lib/marketing/common';
import { smsParts } from '@/lib/marketing/email-design';
import { versionStats, type CampaignObject } from '@/lib/marketing/mailing';
import { campaignOutcomes, deliveryBy, rates, sumDelivery } from '@/lib/marketing/stats';
import { accounts, mayUse } from '@/lib/marketing/whatsapp';
import {
  addCampaignVersion,
  cancelCampaign,
  chatToEnquiry,
  connectSocialAccount,
  copyCampaign,
  launchCampaign,
  pickWinner,
  publishSocialPost,
  scheduleCampaign,
  setCampaignFlag,
  smsFromRecord,
  submitWhatsappTemplate,
  testCampaign,
  whatsappFromRecord,
} from '@/lib/marketing/actions';
import { SmsBox } from './controls';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';
import { ConfirmActionButton } from './confirm-action-button';

type CU = NonNullable<CurrentUser>;
const CAMPAIGNS: CampaignObject[] = ['EmailCampaign', 'SmsCampaign', 'WhatsappCampaign'];
const PEOPLE = ['Contact', 'Enquiry', 'Customer', 'MailingContact', 'SurveyResponse'];
const TH = 'px-4 py-2 text-left text-xs font-medium text-muted';
const THR = 'px-4 py-2 text-right text-xs font-medium text-muted';
const TD = 'px-4 py-1.5';
const TDR = 'px-4 py-1.5 text-right tabular-nums';

async function testFrom(object: string, id: string, input: { to?: string }) {
  'use server';
  return testCampaign(object, id, str(input?.to));
}
async function scheduleFrom(object: string, id: string, input: { at?: string }) {
  'use server';
  // The picker gives India time; stored as UTC.
  const at = str(input?.at);
  return scheduleCampaign(object, id, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? `${at}:00+05:30` : at);
}
async function whatsappFrom(object: string, id: string, input: { templateId?: string; text?: string; document?: string }) {
  'use server';
  return whatsappFromRecord(object, id, { templateId: str(input?.templateId) || undefined, text: str(input?.text), document: input?.document === 'yes' });
}

export async function MarketingButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const orgId = cu.org.id;
  const edit = canMarket(cu) && objectAccess(cu, object).edit;
  const send = edit && hasSystemPermission(cu, 'sendBulkEmail');

  if (CAMPAIGNS.includes(object as CampaignObject)) {
    const status = str(v.status) || 'Draft';
    const open = ['Draft', 'Scheduled'].includes(status);
    const version = isId(v.abVariantOf);
    const test = object === 'EmailCampaign' ? str(v.testEmails) || cu.user.email || '' : str(v.testNumbers);
    return (
      <>
        {object === 'EmailCampaign' && (
          <Link href={`${appHref}/designer/${id}`} className="btn-secondary">
            {open && edit ? 'Design' : 'View design'}
          </Link>
        )}
        {edit && open && <MiniForm action={testFrom.bind(null, object, id) as never} label="Send test" submit="Send" busy="Sending…" fields={[{ name: 'to', label: object === 'EmailCampaign' ? 'Emails (commas)' : 'Mobile numbers (commas)', defaultValue: test, required: true }]} />}
        {send && open && !version && <ConfirmActionButton primary action={launchCampaign.bind(null, object, id)} label={status === 'Scheduled' ? 'Send now' : 'Send'} busy="Queuing…" confirm="Send this campaign to everyone in its audience now? This can't be undone." />}
        {send && status === 'Draft' && !version && <MiniForm action={scheduleFrom.bind(null, object, id) as never} label="Schedule" submit="Schedule" busy="Scheduling…" fields={[{ name: 'at', label: 'Send at (India time, YYYY-MM-DDTHH:MM)', placeholder: '2026-12-20T10:00', required: true }]} />}
        {edit && status === 'Scheduled' && !version && <ActionButton action={cancelCampaign.bind(null, object, id)} label="Unschedule" busy="Unscheduling…" />}
        {edit && status === 'Sending' && !version && <ConfirmActionButton action={cancelCampaign.bind(null, object, id)} label="Stop sending" busy="Stopping…" confirm="Stop sending this campaign? People who haven't got it yet won't get it." />}
        {edit && open && object !== 'WhatsappCampaign' && <ActionButton action={addCampaignVersion.bind(null, object, version ? str(v.abVariantOf) : id)} label="Add A/B version" busy="Copying…" title="A copy to change (subject, design or message); each version goes to a share of the people first" />}
        {send && status === 'Sending' && v.abTest === true && !version && <ConfirmActionButton action={pickWinner.bind(null, object, id, undefined)} label="Pick winner now" busy="Picking…" confirm="Pick the winning version now and send it to everyone left in the audience?" />}
        {edit && <ActionButton action={copyCampaign.bind(null, object, id)} label="Copy" busy="Copying…" />}
        {edit && object === 'EmailCampaign' && <ActionButton action={setCampaignFlag.bind(null, object, id, 'isTemplate', v.isTemplate !== true)} label={v.isTemplate === true ? 'Not a template' : 'Save as template'} busy="Saving…" />}
        {edit && object === 'EmailCampaign' && !open && <ActionButton action={setCampaignFlag.bind(null, object, id, 'archived', v.archived !== true)} label={v.archived === true ? 'Unarchive' : 'Archive'} busy="Saving…" />}
      </>
    );
  }
  if (object === 'MarketingJourney')
    return (
      <Link href={`${appHref}/journeys/${id}`} className="btn-primary">
        Open builder
      </Link>
    );
  if (object === 'Survey')
    return (
      <>
        <Link href={`${appHref}/surveys/${id}`} className="btn-primary">
          Questions & results
        </Link>
        <Link href={`${appHref}/surveys/${id}?view=live`} className="btn-secondary">
          Live session
        </Link>
      </>
    );
  if (object === 'SocialPost' && edit && isId(v.socialAccount) && !['Published', 'Cancelled'].includes(str(v.status))) return <ConfirmActionButton primary action={publishSocialPost.bind(null, id)} label="Publish now" busy="Publishing…" confirm="Post this to your page now?" />;
  if (object === 'SocialAccount' && edit && ['Facebook Page', 'Instagram'].includes(str(v.platform)))
    return <MiniForm action={connectSocialAccount.bind(null, id) as never} label={str(v.status) === 'Connected' ? 'Reconnect' : 'Connect'} submit="Connect" busy="Checking…" fields={[{ name: 'token', label: 'Page access token', type: 'textarea', required: true }]} />;
  if (object === 'WhatsappAccount')
    return (
      <Link href={`${appHref}/whatsapp?view=accounts`} className="btn-secondary">
        Connect & setup
      </Link>
    );
  if (object === 'WhatsappTemplate' && edit && ['Draft', 'Rejected'].includes(str(v.status))) return <ActionButton action={submitWhatsappTemplate.bind(null, id)} label="Send to Meta for approval" busy="Sending…" />;
  if (object === 'ChatConversation')
    return (
      <>
        {str(v.channel) === 'WhatsApp' && (
          <Link href={`${appHref}/whatsapp?c=${id}`} className="btn-secondary">
            Open in WhatsApp inbox
          </Link>
        )}
        {!isId(v.enquiry) && !isId(v.contact) && objectAccess(cu, 'Enquiry').create && <ActionButton action={chatToEnquiry.bind(null, id)} label="Make enquiry" busy="Creating…" />}
      </>
    );

  // WhatsApp (Business API) and SMS from people and documents.
  const doc = isPrintable(object);
  if (!PEOPLE.includes(object) && !doc) return null;
  const waAccount = objectAccess(cu, 'ChatConversation').create ? (await accounts(orgId)).find((a) => recordSecret(a)) : undefined;
  const templates = waAccount ? (await rawRecords(orgId, 'WhatsappTemplate', eqData('status', 'Approved'), 500)).filter((t) => mayUse(cu, t)) : [];
  const sms = objectAccess(cu, 'SmsCampaign').read && Boolean(mkt(cu.org.settings).sms);
  return (
    <>
      {waAccount && (
        <MiniForm
          action={whatsappFrom.bind(null, object, id) as never}
          label="WhatsApp (API)"
          submit="Send"
          busy="Sending…"
          title="Through your WhatsApp Business number; the conversation goes to the WhatsApp inbox"
          fields={[
            { name: 'templateId', label: 'Template (needed to start a conversation)', type: 'select', options: [{ value: '', label: 'No template: a message (only within 24 h of their last message)' }, ...templates.map((t) => ({ value: t.id, label: `${t.name} (${str(t.data.language)})` }))] },
            { name: 'text', label: 'Message', type: 'textarea' },
            ...(doc ? [{ name: 'document', label: 'Add the link to this document (with Download PDF)', type: 'check' as const }] : []),
          ]}
        />
      )}
      {sms && PEOPLE.includes(object) && <SmsBox send={smsFromRecord.bind(null, object, id)} />}
    </>
  );
}

export async function MarketingPanels({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  if (!CAMPAIGNS.includes(object as CampaignObject)) return null;
  const orgId = cu.org.id;
  const c = { id: record.id, name: String(record.values.name ?? ''), ownerId: null, data: record.values };
  const status = str(record.values.status) || 'Draft';
  const preview = ['Draft', 'Scheduled'].includes(status) && !isId(record.values.abVariantOf) ? await audiencePreview(cu, object as CampaignObject, record.id) : null;
  const d = (await deliveryBy(orgId, object as CampaignObject)).get(record.id) ?? sumDelivery([]);
  const r = rates(d);
  const o = (await campaignOutcomes(orgId)).get(`${object}:${record.id}`);
  const versions = record.values.abTest === true && !isId(record.values.abVariantOf) ? await versionStats(orgId, object as CampaignObject, c) : [];
  const sms = object === 'SmsCampaign' ? smsParts(str(record.values.message)) : null;
  return (
    <section className="card overflow-hidden">
      <div className="border-b border-line px-5 py-3">
        <h2 className="font-semibold">Sending</h2>
      </div>
      <div className="grid gap-4 p-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {preview && (
          <div>
            <p className="text-xs text-muted">Would reach now</p>
            <p className="text-xl font-semibold tabular-nums">{preview.reach}</p>
            <p className="text-xs text-muted">
              of {preview.total} · {preview.optedOut} opted out · {preview.duplicates} duplicates · {preview.missing} without {object === 'EmailCampaign' ? 'email' : 'mobile'}
            </p>
            {preview.sample.length > 0 && <p className="mt-1 text-xs text-muted">e.g. {preview.sample.slice(0, 3).join(', ')}</p>}
          </div>
        )}
        {sms && (
          <div>
            <p className="text-xs text-muted">Message length</p>
            <p className="text-xl font-semibold tabular-nums">
              {sms.length} chars · {sms.parts} SMS
            </p>
            <p className="text-xs text-muted">{sms.unicode ? 'Unicode (70 per SMS)' : '160 per SMS'}; the stop link adds about 35 characters. {mkt(cu.org.settings).smsCredits ?? 0} credits left.</p>
          </div>
        )}
        <div>
          <p className="text-xs text-muted">Sent</p>
          <p className="text-xl font-semibold tabular-nums">{d.sent}</p>
          <p className="text-xs text-muted">
            {d.queued ? `${d.queued} queued · ` : ''}
            {r.delivery}% delivered · {d.failed} failed
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">{object === 'WhatsappCampaign' ? 'Read' : 'Opened / clicked'}</p>
          <p className="text-xl font-semibold tabular-nums">
            {r.open}%{object !== 'WhatsappCampaign' && ` / ${r.click}%`}
          </p>
          <p className="text-xs text-muted">
            {d.replied} replied · {r.bounce}% bounced
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">Enquiries · orders · revenue</p>
          <p className="text-xl font-semibold tabular-nums">
            {o?.leads ?? 0} · {o?.orders ?? 0}
          </p>
          <p className="text-xs text-muted">{formatINR(o?.invoiced ?? 0, { decimals: 0 })} invoiced</p>
        </div>
      </div>
      {versions.length > 1 && (
        <table className="w-full border-t border-line text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>A/B version</th>
              <th className={THR}>Sent</th>
              <th className={THR}>Opened</th>
              <th className={THR}>Clicked</th>
              <th className={THR}>Replied</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((s) => (
              <tr key={s.v.id} className="border-t border-line">
                <td className={TD}>
                  <Link href={`${appHref}/${object}/${s.v.id}`} className="text-el hover:underline">
                    {s.v.name}
                  </Link>
                  {s.v.data.abWinner === true && <span className="ml-2 text-xs text-emerald-700">winner</span>}
                </td>
                <td className={TDR}>{s.sent}</td>
                <td className={TDR}>{s.opened}</td>
                <td className={TDR}>{s.clicked}</td>
                <td className={TDR}>{s.replied}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="border-t border-line px-5 py-2 text-xs text-muted">
        <Link href={`${appHref}/MailingTrace?pf=${object === 'EmailCampaign' ? 'emailCampaign' : object === 'SmsCampaign' ? 'smsCampaign' : 'whatsappCampaign'}&pid=${record.id}`} className="underline">
          Every message sent
        </Link>{' '}
        ·{' '}
        <Link href={`${appHref}/mailings`} className="underline">
          All mailings
        </Link>
      </p>
    </section>
  );
}
