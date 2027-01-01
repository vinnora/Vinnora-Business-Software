'use client';

import { useState } from 'react';
import { Copy, Download } from 'lucide-react';

/** The recovery codes, the one time they are shown. */
export function RecoveryCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Vinnora recovery codes\nEach works once, in place of a code from your authenticator app.\n\n${text}\n`], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vinnora-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <strong>Save these recovery codes now.</strong> They are shown only once. If you lose your phone, each one signs you in once.
      </p>
      <ul aria-label="Recovery codes" className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md border border-line bg-gray-50 p-4 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={download}>
          <Download className="h-4 w-4" aria-hidden /> Download
        </button>
        <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => setCopied(false))}>
          <Copy className="h-4 w-4" aria-hidden /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

/** The QR code to scan, and the same key to type. */
export function SetupKey({ qr, secret }: { qr: string; secret: string }) {
  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Install an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.</li>
        <li>In the app, add an account and scan this code.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>
      <div role="img" aria-label="QR code for your authenticator app" className="h-44 w-44 rounded-md border border-line bg-white p-3 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
      <p className="text-xs text-muted">
        On your phone already, or can’t scan? Type this key into the app:{' '}
        <code className="select-all break-all font-mono text-gray-900">{secret.match(/.{1,4}/g)?.join(' ')}</code>
      </p>
    </div>
  );
}
