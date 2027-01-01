import { describe, expect, it } from 'vitest';
import { readXlsx, writeXlsx } from '@/lib/import/xlsx';
import { writeZip, ZipError } from '@/lib/import/zip';

const book = (sheet: string | Buffer, extra: { name: string; data: string | Buffer }[] = []) => writeZip([{ name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>' }, { name: 'xl/worksheets/sheet1.xml', data: sheet }, ...extra]);
function refusedFast(buf: Buffer) {
  const t = Date.now();
  expect(() => readXlsx(buf)).toThrow(ZipError);
  expect(Date.now() - t).toBeLessThan(2000);
}

describe('ordinary files', () => {
  it('come back as written', () => {
    const b = writeXlsx('Customers', ['Name', 'Amount', 'Date', 'Active'], [[{ t: 's', v: 'A & B <Co>' }, { t: 'n', v: 12.5 }, { t: 'd', v: '2026-12-01' }, { t: 'b', v: true }], [{ t: 's', v: 'தமிழ்' }, null, null, null]]);
    expect(readXlsx(b)).toEqual([['Name', 'Amount', 'Date', 'Active'], ['A & B <Co>', '12.5', '2026-12-01', 'TRUE'], ['தமிழ்']]);
  });
  it('read shared, rich and phonetic text, gaps and empty cells', () => {
    const shared = '<sst><si><t>Plain</t></si><si><r><rPr><b/></rPr><t>Ri</t></r><r><t>ch</t></r><rPh sb="0"><t>zzz</t></rPh></si><si/></sst>';
    const sheet = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="B3"/><c r="C3"><v>7</v></c></row></sheetData>';
    expect(readXlsx(book(sheet, [{ name: 'xl/sharedStrings.xml', data: shared }]))).toEqual([['Plain', '', 'Rich'], ['', '', '7']]);
  });
});

describe('harmful files are refused quickly', () => {
  it('a small file that unpacks to a huge one', () => {
    const b = book(Buffer.alloc(300 * 1024 * 1024, 32));
    expect(b.length).toBeLessThan(1024 * 1024);
    refusedFast(b);
  });
  it('a far row or column', () => {
    refusedFast(book('<row r="999999999"><c r="A1"><v>1</v></c></row>'));
    refusedFast(book('<row r="1"><c r="ZZZZZZ1"><v>1</v></c></row>'));
  });
  it('a million unclosed tags do not hang it', () => {
    for (const s of ['<row>', '<row', '<row r="1"><c', '<row r="1"><c>']) {
      const t = Date.now();
      try {
        readXlsx(book(s.repeat(1_000_000)));
      } catch (e) {
        expect(e).toBeInstanceOf(ZipError);
      }
      expect(Date.now() - t).toBeLessThan(2000);
    }
  });
});
