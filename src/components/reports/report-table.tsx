/** Report results as tables: tabular list, summary with subtotals, matrix pivot. No hooks: usable on server and client. */
import Link from 'next/link';
import { Fragment } from 'react';
import { FieldValue } from '@/components/records/field-value';
import { formatAgg, type AggValues, type GroupNode, type ReportResult } from '@/lib/reports/types';

const th = 'whitespace-nowrap px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-gray-500';
const td = 'px-3 py-2 align-top';
const num = 'px-3 py-2 text-right tabular-nums align-top whitespace-nowrap';

function Aggs({ values, result, compact }: { values: AggValues | undefined; result: ReportResult; compact?: boolean }) {
  if (result.aggregates.length === 1 || compact) return <>{formatAgg(values?.[0] ?? null, result.aggregates[0])}</>;
  return (
    <div className="space-y-0.5">
      {result.aggregates.map((m, i) => (
        <div key={i}>
          <span className="mr-1 text-[10px] text-muted">{m.label}</span>
          {formatAgg(values?.[i] ?? null, m)}
        </div>
      ))}
    </div>
  );
}

function DetailCells({ result, i, appHref }: { result: ReportResult; i: number; appHref?: string }) {
  const r = result.rows[i];
  return (
    <>
      {result.columns.map((c) => (
        <td key={c.apiName} className={`${td} max-w-xs truncate`}>
          {c.apiName === 'name' && appHref ? (
            <Link href={`${appHref}/${result.objectApi}/${r.id}`} className="font-medium text-el hover:underline">
              {String(r.values.name || '(no name)')}
            </Link>
          ) : (
            <FieldValue field={{ apiName: c.apiName, type: c.type, settings: c.settings }} value={r.values[c.apiName]} refName={r.refNames[c.apiName]} appHref={appHref} />
          )}
        </td>
      ))}
    </>
  );
}

function Tabular({ result, appHref, maxRows }: { result: ReportResult; appHref?: string; maxRows?: number }) {
  const rows = maxRows ? result.rows.slice(0, maxRows) : result.rows;
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-line bg-gray-50/80">
        <tr>
          {result.columns.map((c) => (
            <th key={c.apiName} className={th} scope="col">
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.id} className="border-b border-line last:border-0 hover:bg-el-tint/40">
            <DetailCells result={result} i={i} appHref={appHref} />
          </tr>
        ))}
        {!rows.length && (
          <tr>
            <td colSpan={result.columns.length} className="px-3 py-10 text-center text-muted">
              No records match this report.
            </td>
          </tr>
        )}
      </tbody>
      <tfoot className="border-t-2 border-line bg-gray-50/80 text-sm font-semibold">
        <tr>
          <td colSpan={result.columns.length} className={td}>
            <span className="mr-4">Grand total</span>
            {result.aggregates.map((m, i) => (
              <span key={i} className="mr-4 font-normal">
                {m.label}: <span className="font-semibold tabular-nums">{formatAgg(result.totals[i], m)}</span>
              </span>
            ))}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

function Summary({ result, appHref }: { result: ReportResult; appHref?: string }) {
  const showRows = result.columns.length > 0;
  const span = showRows ? result.columns.length : 1;
  const rowsFor = (n: GroupNode, level: number): React.ReactNode => (
    <Fragment key={`${level}-${n.key}`}>
      <tr className={level === 0 ? 'border-t border-line bg-el-tint/50' : 'border-t border-line/60 bg-gray-50/60'}>
        <td className={`${td} font-medium`} colSpan={showRows ? span : 1} style={{ paddingLeft: 12 + level * 20 }}>
          <span className="mr-1 text-xs font-normal text-muted">{result.groupLabels[level]}:</span>
          {n.label} <span className="text-xs font-normal text-muted">({n.count.toLocaleString('en-IN')})</span>
        </td>
        {result.aggregates.map((_, i) => (
          <td key={i} className={`${num} font-medium`}>
            {formatAgg(n.values[i], result.aggregates[i])}
          </td>
        ))}
      </tr>
      {n.children?.map((c) => rowsFor(c, level + 1))}
      {showRows &&
        n.rowIdx?.map((ri) => (
          <tr key={result.rows[ri].id} className="border-t border-line/40 hover:bg-el-tint/30">
            <DetailCells result={result} i={ri} appHref={appHref} />
            {result.aggregates.map((_, i) => (
              <td key={i} />
            ))}
          </tr>
        ))}
    </Fragment>
  );
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-line bg-gray-50/80">
        <tr>
          {showRows ? (
            result.columns.map((c) => (
              <th key={c.apiName} className={th} scope="col">
                {c.label}
              </th>
            ))
          ) : (
            <th className={th} scope="col">
              {result.groupLabels.join(' › ')}
            </th>
          )}
          {result.aggregates.map((m, i) => (
            <th key={i} className={`${th} text-right`} scope="col">
              {m.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {result.groups.map((g) => rowsFor(g, 0))}
        {!result.groups.length && (
          <tr>
            <td colSpan={span + result.aggregates.length} className="px-3 py-10 text-center text-muted">
              No records match this report.
            </td>
          </tr>
        )}
      </tbody>
      <tfoot className="border-t-2 border-line bg-gray-50/80 font-semibold">
        <tr>
          <td className={td} colSpan={span}>
            Grand total <span className="text-xs font-normal text-muted">({result.count.toLocaleString('en-IN')})</span>
          </td>
          {result.aggregates.map((m, i) => (
            <td key={i} className={num}>
              {formatAgg(result.totals[i], m)}
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}

function Matrix({ result }: { result: ReportResult }) {
  const depth = result.groupLabels.length;
  const flat: { node: GroupNode; level: number; parent?: string }[] = [];
  for (const g of result.groups) {
    flat.push({ node: g, level: 0 });
    for (const c of g.children || []) flat.push({ node: c, level: 1, parent: g.label });
  }
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-line bg-gray-50/80">
        <tr>
          <th className={th} scope="col">
            {result.groupLabels.join(' › ')}
            {result.colGroupLabel && <span className="font-normal normal-case text-muted"> / {result.colGroupLabel}</span>}
          </th>
          {result.colGroups.map((c) => (
            <th key={c.key} className={`${th} text-right`} scope="col">
              {c.label}
            </th>
          ))}
          <th className={`${th} text-right`} scope="col">
            Total
          </th>
        </tr>
      </thead>
      <tbody>
        {flat.map(({ node, level }, idx) => (
          <tr key={`${idx}-${node.key}`} className={`border-t border-line ${level === 0 && depth > 1 ? 'bg-el-tint/50 font-medium' : ''}`}>
            <th scope="row" className={`${td} text-left font-medium`} style={{ paddingLeft: 12 + level * 20 }}>
              {node.label}
            </th>
            {result.colGroups.map((c) => (
              <td key={c.key} className={num}>
                <Aggs values={node.cells?.[c.key]} result={result} />
              </td>
            ))}
            <td className={`${num} font-semibold`}>
              <Aggs values={node.values} result={result} />
            </td>
          </tr>
        ))}
        {!flat.length && (
          <tr>
            <td colSpan={result.colGroups.length + 2} className="px-3 py-10 text-center text-muted">
              No records match this report.
            </td>
          </tr>
        )}
      </tbody>
      <tfoot className="border-t-2 border-line bg-gray-50/80 font-semibold">
        <tr>
          <th scope="row" className={`${td} text-left`}>
            Total
          </th>
          {result.colGroups.map((c) => (
            <td key={c.key} className={num}>
              <Aggs values={result.colTotals[c.key]} result={result} />
            </td>
          ))}
          <td className={num}>
            <Aggs values={result.totals} result={result} />
          </td>
        </tr>
      </tfoot>
    </table>
  );
}

export function ReportTable({ result, appHref }: { result: ReportResult; appHref?: string }) {
  return (
    <div className="overflow-x-auto">
      {result.format === 'matrix' && result.colGroups.length ? <Matrix result={result} /> : result.format === 'tabular' || (!result.groups.length && !result.groupLabels.length) ? <Tabular result={result} appHref={appHref} /> : <Summary result={result} appHref={appHref} />}
    </div>
  );
}

/** Notes about the result: truncation and omitted detail rows. */
export function ResultNotes({ result }: { result: ReportResult }) {
  const notes: string[] = [];
  if (result.truncated) notes.push(`More than ${result.maxRows.toLocaleString('en-IN')} records match: showing the first ${result.maxRows.toLocaleString('en-IN')}. Add filters to narrow the report.`);
  if (result.rowsOmitted) notes.push(`Detail rows are shown for the first ${result.rows.length.toLocaleString('en-IN')} records; totals include all ${result.count.toLocaleString('en-IN')}.`);
  if (!notes.length) return null;
  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  );
}
