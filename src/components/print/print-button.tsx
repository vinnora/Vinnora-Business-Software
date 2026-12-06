'use client';

import { Download } from 'lucide-react';

/** Opens the browser's print dialog; "Save as PDF" there gives the PDF. */
export function PrintButton({ label = 'Download PDF' }: { label?: string }) {
  return (
    <button type="button" className="btn-primary" onClick={() => window.print()}>
      <Download className="h-4 w-4" /> {label}
    </button>
  );
}
