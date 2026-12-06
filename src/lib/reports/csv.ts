/** A report result as CSV text (with a BOM so Excel reads ₹ and Indian names correctly). */
import { formatDateTimeIN } from '@/lib/india';
import type { GroupNode, ReportField, ReportResult, ResultRow } from './types';

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'number' ? String(v) : String(v);
  // Stop spreadsheet apps from running text as a formula.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const line = (cells: unknown[]) => cells.map(cell).join(',');

function plain(f: ReportField, r: ResultRow): unknown {
  const v = r.values[f.apiName];
  if (v === null || v === undefined || v === '') return '';
  if (f.type === 'lookup' || f.type === 'masterdetail') return r.refNames[f.apiName] || v;
  if (f.type === 'picklist') return f.settings.values?.find((x) => x.value === v)?.label || v;
  if (Array.isArray(v)) return v.join('; ');
  if (f.type === 'datetime') return formatDateTimeIN(v);
  if (f.type === 'checkbox') return v === true || v === 'true' ? 'Yes' : 'No';
  if (typeof v === 'object') {
    const g = v as { lat?: number; lng?: number };
    return g.lat !== undefined ? `${g.lat}, ${g.lng}` : JSON.stringify(v);
  }
  return v;
}

export function reportCsv(result: ReportResult): string {
  const out: string[] = [];
  const aggHeads = result.aggregates.map((a) => a.label);

  if (result.format === 'matrix' && result.colGroups.length) {
    const depth = result.groupLabels.length;
    out.push(line([...result.groupLabels, ...result.colGroups.flatMap((c) => aggHeads.map((a) => (aggHeads.length > 1 ? `${c.label} - ${a}` : c.label))), ...aggHeads.map((a) => (aggHeads.length > 1 ? `Total - ${a}` : 'Total'))]));
    const walk = (n: GroupNode, path: string[]) => {
      const labels = [...path, n.label];
      out.push(line([...labels, ...Array(depth - labels.length).fill(''), ...result.colGroups.flatMap((c) => result.aggregates.map((_, i) => n.cells?.[c.key]?.[i] ?? '')), ...n.values]));
      n.children?.forEach((ch) => walk(ch, labels));
    };
    result.groups.forEach((g) => walk(g, []));
    out.push(line(['Total', ...Array(depth - 1).fill(''), ...result.colGroups.flatMap((c) => result.aggregates.map((_, i) => result.colTotals[c.key]?.[i] ?? '')), ...result.totals]));
  } else if (result.format !== 'tabular' && result.groupLabels.length) {
    const depth = result.groupLabels.length;
    const cols = result.columns;
    out.push(line([...result.groupLabels, ...cols.map((c) => c.label), ...aggHeads]));
    const walk = (n: GroupNode, path: string[]) => {
      const labels = [...path, n.label];
      out.push(line([...labels, ...Array(depth - labels.length).fill(''), ...cols.map(() => ''), ...n.values]));
      n.children?.forEach((ch) => walk(ch, labels));
      n.rowIdx?.forEach((ri) => out.push(line([...labels, ...cols.map((c) => plain(c, result.rows[ri])), ...aggHeads.map(() => '')])));
    };
    result.groups.forEach((g) => walk(g, []));
    out.push(line(['Grand total', ...Array(depth - 1 + cols.length).fill(''), ...result.totals]));
  } else {
    out.push(line(result.columns.map((c) => c.label)));
    for (const r of result.rows) out.push(line(result.columns.map((c) => plain(c, r))));
    out.push('');
    result.aggregates.forEach((a, i) => out.push(line([`Grand total: ${a.label}`, result.totals[i]])));
  }
  if (result.rowsOmitted) out.push('', line([`Detail rows for the first ${result.rows.length} of ${result.count} records; totals include all.`]));
  if (result.truncated) out.push('', line([`Only the first ${result.maxRows} records were read.`]));
  return `﻿${out.join('\r\n')}\r\n`;
}
