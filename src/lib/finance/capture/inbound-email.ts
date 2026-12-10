/**
 * Reads an email posted by an inbound email service. Accepts:
 *   - multipart/form-data with the attachments as files (SendGrid Inbound Parse, Mailgun routes,
 *     Cloudmailin multipart) and from / subject fields;
 *   - the plain-text body (text, body-plain, TextBody) and the recipient (to, recipient, To) when present;
 *   - JSON in Postmark's inbound format: { From, Subject, Attachments: [{ Name, Content (base64), ContentType }] },
 *     or the same with lower-case keys { from, subject, attachments: [{ filename, content, contentType }] }.
 * Server-only.
 */
import type { NextRequest } from 'next/server';

export interface Attachment {
  name: string;
  type: string;
  bytes: Buffer;
}

export interface InboundEmail {
  from: string;
  /** Who it was sent to (the alias), when the service passes it. */
  to: string;
  subject: string;
  /** The plain-text body, when the service passes it. */
  text: string;
  files: Attachment[];
}

/** Null when the body can't be read. */
export async function readInboundEmail(req: NextRequest): Promise<InboundEmail | null> {
  let from = '';
  let subject = '';
  let to = '';
  let text = '';
  const files: Attachment[] = [];
  const type = req.headers.get('content-type') ?? '';
  try {
    if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
      const form = await req.formData();
      from = String(form.get('from') ?? form.get('sender') ?? form.get('From') ?? '');
      subject = String(form.get('subject') ?? form.get('Subject') ?? '');
      to = String(form.get('to') ?? form.get('recipient') ?? form.get('To') ?? '');
      text = String(form.get('text') ?? form.get('body-plain') ?? form.get('stripped-text') ?? form.get('plain') ?? '');
      for (const [, v] of form.entries()) {
        if (v instanceof File && v.size) files.push({ name: v.name, type: v.type, bytes: Buffer.from(await v.arrayBuffer()) });
      }
    } else {
      const body = (await req.json()) as Record<string, unknown>;
      const data = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
      from = String(data.From ?? data.from ?? '');
      subject = String(data.Subject ?? data.subject ?? '');
      to = String(data.To ?? data.to ?? data.OriginalRecipient ?? '');
      text = String(data.TextBody ?? data.text ?? data.StrippedTextReply ?? data.plain ?? '');
      const list = (data.Attachments ?? data.attachments ?? []) as Record<string, unknown>[];
      for (const a of Array.isArray(list) ? list : []) {
        const content = String(a.Content ?? a.content ?? '');
        if (!content) continue;
        files.push({ name: String(a.Name ?? a.filename ?? a.name ?? 'attachment'), type: String(a.ContentType ?? a.contentType ?? a.content_type ?? ''), bytes: Buffer.from(content, 'base64') });
      }
    }
  } catch {
    return null;
  }
  return { from, to, subject, text: text.slice(0, 20000), files };
}

/** The bare address in "Name <a@b.c>". */
export const senderAddress = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
