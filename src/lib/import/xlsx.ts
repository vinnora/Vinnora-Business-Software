/** Read the first worksheet of an .xlsx file, and write a one-sheet .xlsx. Server-only. */
import { isoToSerial, serialToIso } from './serial';
import { openZip, writeZip, ZipError } from './zip';

export { isoToSerial, serialToIso };

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

const xmlEscape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Characters XML 1.0 doesn't allow.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');

const xmlUnescape = (s: string) =>
  s
    .replace(/_x([0-9a-fA-F]{4})_/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** "A" → 0, "AB" → 27. */
function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function colLetters(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** Number format codes that show a date or time (ignoring colours, literals and escapes). */
function isDateFormat(code: string): boolean {
  const bare = code
    .replace(/\[[^\]]*\]/g, '')
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '');
  return /[dmyhs]/i.test(bare) && !/[0#?]/.test(bare.replace(/[dmyhs]/gi, ''));
}

/** Style index → is a date, from styles.xml. */
function dateStyles(stylesXml: string | undefined): boolean[] {
  if (!stylesXml) return [];
  const custom = new Map<number, string>();
  for (const m of elements(stylesXml, 'numFmt')) {
    const id = /\bnumFmtId="(\d+)"/.exec(m.attrs)?.[1];
    const code = /\bformatCode="([^"]*)"/.exec(m.attrs)?.[1];
    if (id && code !== undefined) custom.set(Number(id), xmlUnescape(code));
  }
  return [...elements(firstBody(stylesXml, 'cellXfs') ?? '', 'xf')].map((m) => {
    const id = Number(/\bnumFmtId="(\d+)"/.exec(m.attrs)?.[1] ?? 0);
    return BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!));
  });
}

/** Far more than an import takes (MAX_IMPORT_ROWS): beyond this the file is a mistake or an attack. */
const MAX_ROWS = 100_000;
const MAX_COLS = 1_000;
const MAX_CELLS = 2_000_000;

/**
 * Every <tag …>…</tag> (or <tag …/>) in order. Scans forward once, so a damaged or hostile file with
 * thousands of unclosed tags can't make it slow the way a regular expression would.
 */
function* elements(xml: string, tag: string): Generator<{ attrs: string; body: string }> {
  const openTag = `<${tag}`;
  const close = `</${tag}>`;
  let i = 0;
  while ((i = xml.indexOf(openTag, i)) >= 0) {
    const after = xml.charCodeAt(i + openTag.length);
    // <r> is not <rPr>: the name must end here (space, tab, newline, "/" or ">").
    if (!(after === 62 || after === 47 || after === 32 || after === 9 || after === 10 || after === 13)) {
      i += openTag.length;
      continue;
    }
    const gt = xml.indexOf('>', i);
    if (gt < 0) return;
    if (xml[gt - 1] === '/') {
      yield { attrs: xml.slice(i + openTag.length, gt - 1), body: '' };
      i = gt + 1;
      continue;
    }
    const end = xml.indexOf(close, gt);
    if (end < 0) return;
    yield { attrs: xml.slice(i + openTag.length, gt), body: xml.slice(gt + 1, end) };
    i = end + close.length;
  }
}

/** The body of the first <tag>, or undefined. */
const firstBody = (xml: string, tag: string): string | undefined => elements(xml, tag).next().value?.body;

/** Text of an <si> or <is> element: plain <t> or rich-text runs (phonetic runs skipped). */
function richText(xml: string): string {
  // Phonetic runs go first: what is left is the text people see.
  let plain = xml;
  if (xml.includes('<rPh')) {
    plain = '';
    let from = 0;
    for (let i = xml.indexOf('<rPh'); i >= 0; i = xml.indexOf('<rPh', from)) {
      plain += xml.slice(from, i);
      const end = xml.indexOf('</rPh>', i);
      from = end < 0 ? xml.length : end + 6;
    }
    plain += xml.slice(from);
  }
  let out = '';
  for (const t of elements(plain, 't')) out += xmlUnescape(t.body);
  return out;
}

/** Resolve a relationship target ("worksheets/sheet1.xml" or "/xl/worksheets/sheet1.xml"). */
function resolvePart(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `xl/${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.') out.push(p);
  }
  return out.join('/');
}

/** Cells of the first worksheet as text. Dates come back as YYYY-MM-DD (or with THH:MM). */
export function readXlsx(buf: Buffer): string[][] {
  let files: (name: string) => Buffer | undefined;
  try {
    files = openZip(buf);
  } catch (e) {
    if (e instanceof ZipError) throw e;
    throw new ZipError('This is not a valid .xlsx file');
  }
  const text = (name: string) => files(name)?.toString('utf8');

  const workbook = text('xl/workbook.xml');
  if (!workbook) throw new ZipError('This file has no worksheets. Save it as .xlsx or .csv and try again.');
  const sheetAttrs = elements(workbook, 'sheet').next().value?.attrs ?? '';
  const firstSheet = /\br:id="([^"]+)"/.exec(sheetAttrs)?.[1] || /\bid="([^"]+)"/.exec(sheetAttrs)?.[1];
  const rels = text('xl/_rels/workbook.xml.rels') || '';
  let sheetPath = 'xl/worksheets/sheet1.xml';
  if (firstSheet) {
    for (const m of elements(rels, 'Relationship')) {
      const id = /\bId="([^"]+)"/.exec(m.attrs)?.[1];
      const target = /\bTarget="([^"]+)"/.exec(m.attrs)?.[1];
      if (id === firstSheet && target) sheetPath = resolvePart(target);
    }
  }
  const sheet = text(sheetPath);
  if (!sheet) throw new ZipError('Could not read the first worksheet');

  const shared: string[] = [];
  for (const m of elements(text('xl/sharedStrings.xml') || '', 'si')) {
    if (shared.length >= MAX_CELLS) throw new ZipError('This spreadsheet has too many cells. Split it into smaller files.');
    shared.push(richText(m.body));
  }
  const isDate = dateStyles(text('xl/styles.xml'));

  const rows: string[][] = [];
  let cells = 0;
  for (const rm of elements(sheet, 'row')) {
    const rIdx = Number(/\br="(\d+)"/.exec(rm.attrs)?.[1] ?? rows.length + 1) - 1;
    if (rIdx < 0 || rIdx >= MAX_ROWS) throw new ZipError(`This spreadsheet has more than ${MAX_ROWS.toLocaleString('en-IN')} rows. Delete empty rows at the end, or split it into smaller files.`);
    const row: string[] = [];
    let next = 0;
    for (const cm of elements(rm.body, 'c')) {
      const a = cm.attrs;
      const body = cm.body;
      const ref = /\br="([A-Z]+)\d+"/.exec(a)?.[1];
      const ci = ref ? colIndex(ref) : next;
      if (!(ci < MAX_COLS)) throw new ZipError(`This spreadsheet has more than ${MAX_COLS.toLocaleString('en-IN')} columns`);
      next = ci + 1;
      const t = /\bt="([^"]+)"/.exec(a)?.[1];
      const s = Number(/\bs="(\d+)"/.exec(a)?.[1] ?? 0);
      const v = firstBody(body, 'v');
      let out = '';
      if (t === 's') out = v !== undefined ? (shared[Number(v)] ?? '') : '';
      else if (t === 'inlineStr') out = richText(firstBody(body, 'is') ?? '');
      else if (t === 'str') out = v !== undefined ? xmlUnescape(v) : '';
      else if (t === 'b') out = v === '1' ? 'TRUE' : 'FALSE';
      else if (t === 'e') out = '';
      else if (t === 'd') out = v ? xmlUnescape(v).slice(0, 16) : '';
      else if (v !== undefined) {
        const n = Number(v);
        out = isDate[s] && Number.isFinite(n) ? serialToIso(n) : v;
      }
      row[ci] = out;
    }
    cells += row.length;
    if (cells > MAX_CELLS) throw new ZipError('This spreadsheet has too many cells. Split it into smaller files.');
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
    while (rows.length < rIdx) rows.push([]);
    rows[rIdx] = row;
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/* ------------------------------------------------------------------ */
/* Write                                                               */
/* ------------------------------------------------------------------ */

/** A cell to write: text, number, boolean, date ("YYYY-MM-DD") or date-time ("YYYY-MM-DDTHH:MM"). */
export type XCell = { t: 's'; v: string } | { t: 'n'; v: number } | { t: 'b'; v: boolean } | { t: 'd'; v: string } | { t: 'dt'; v: string } | null;

/** Style ids in the styles.xml below. */
const STYLE = { header: 1, date: 2, datetime: 3 } as const;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yyyy"/><numFmt numFmtId="165" formatCode="dd\\-mmm\\-yyyy hh:mm"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** A one-sheet workbook: the first row is a bold, frozen header; columns are sized to fit. */
export function writeXlsx(sheetName: string, header: string[], rows: XCell[][]): Buffer {
  const safeName = (sheetName.replace(/[\\/?*[\]:]/g, ' ').trim() || 'Sheet1').slice(0, 31);
  const widths = header.map((h) => Math.max(8, h.length + 2));
  const cellXml = (c: XCell, ref: string): string => {
    if (!c) return '';
    switch (c.t) {
      case 'n':
        return Number.isFinite(c.v) ? `<c r="${ref}"><v>${c.v}</v></c>` : '';
      case 'b':
        return `<c r="${ref}" t="b"><v>${c.v ? 1 : 0}</v></c>`;
      case 'd':
      case 'dt': {
        const serial = isoToSerial(c.v);
        if (serial === null) return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(c.v)}</t></is></c>`;
        return `<c r="${ref}" s="${c.t === 'd' ? STYLE.date : STYLE.datetime}"><v>${serial}</v></c>`;
      }
      default:
        return c.v === '' ? '' : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(c.v)}</t></is></c>`;
    }
  };
  const lines: string[] = [];
  lines.push(`<row r="1">${header.map((h, i) => `<c r="${colLetters(i)}1" t="inlineStr" s="${STYLE.header}"><is><t xml:space="preserve">${xmlEscape(h)}</t></is></c>`).join('')}</row>`);
  rows.forEach((r, ri) => {
    const rn = ri + 2;
    lines.push(
      `<row r="${rn}">${r
        .map((c, ci) => {
          if (c) {
            const len = c.t === 's' ? Math.min(60, Math.max(...c.v.split('\n').map((x) => x.length))) : c.t === 'n' ? String(c.v).length + 2 : c.t === 'dt' ? 18 : 12;
            if (ci < widths.length) widths[ci] = Math.max(widths[ci], Math.min(60, len + 2));
          }
          return cellXml(c, `${colLetters(ci)}${rn}`);
        })
        .join('')}</row>`,
    );
  });
  const lastCol = colLetters(Math.max(0, header.length - 1));
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${lastCol}${rows.length + 1}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${header.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}
<sheetData>${lines.join('')}</sheetData>
${header.length ? `<autoFilter ref="A1:${lastCol}${rows.length + 1}"/>` : ''}
</worksheet>`;

  return writeZip([
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`,
    },
    {
      name: 'docProps/app.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Vinnora</Application></Properties>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEscape(safeName)}" sheetId="1" r:id="rId1"/></sheets>${header.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xmlEscape(safeName.replace(/'/g, "''"))}'!$A$1:$${lastCol}$${rows.length + 1}</definedName></definedNames>` : ''}</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', data: STYLES_XML },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ]);
}
