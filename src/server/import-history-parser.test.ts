import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseXlsxWorkbookBuffer } from './import-history-parser.js';

type ZipEntryInput = {
  name: string;
  data: string | Buffer;
  compress?: boolean;
  uncompressedSizeOverride?: number;
};

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries: readonly ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compress = entry.compress !== false;
    const compressed = compress ? deflateRawSync(data) : data;
    const method = compress ? 8 : 0;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.uncompressedSizeOverride ?? data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.uncompressedSizeOverride ?? data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralOffset = offset;
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, end]);
}

function workbookXml(sheetXml: string, options: { sharedStrings?: readonly string[]; sheetCount?: number; externalSheetRelationship?: boolean; worksheetRelationships?: string; additionalSheetXml?: readonly string[] } = {}): Buffer {
  const sharedStrings = options.sharedStrings ?? ['PAIDTOKEN', 'FILLTOKEN'];
  const sheetCount = options.sheetCount ?? 1;
  const sheets = Array.from({ length: sheetCount }, (_, index) => `<sheet name="Sheet${index + 1}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  const rels = Array.from({ length: sheetCount }, (_, index) => options.externalSheetRelationship && index === 0
    ? `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="https://example.invalid/sheet.xlsx" TargetMode="External"/>`
    : `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`
    + `<Relationship Id="rId${sheetCount + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
  return createZip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>` },
    { name: 'xl/sharedStrings.xml', data: `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((value) => `<si><t>${value}</t></si>`).join('')}</sst>` },
    { name: 'xl/styles.xml', data: '<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill></fill></fills><cellXfs count="3"><xf fillId="0"/><xf fillId="0"/><xf fillId="2"/></cellXfs></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
    ...(options.worksheetRelationships ? [{ name: 'xl/worksheets/_rels/sheet1.xml.rels', data: options.worksheetRelationships }] : []),
    ...Array.from({ length: sheetCount - 1 }, (_, index) => ({
      name: `xl/worksheets/sheet${index + 2}.xml`,
      data: options.additionalSheetXml?.[index] ?? '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>'
    }))
  ]);
}

describe('parser XLSX impor historis', () => {
  it('membaca shared string, angka, cached formula, fill non-default, dan mengabaikan styled blank', async () => {
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">'
      + '<c r="A1" t="s"><v>0</v></c>'
      + '<c r="B1"><v>42</v></c>'
      + '<c r="C1"><f>SUM(1,2)</f><v>3</v></c>'
      + '<c r="D1" s="1"/>'
      + '<c r="E1" s="2" t="s"><v>1</v></c>'
      + '</row></sheetData></worksheet>';
    const workbook = await parseXlsxWorkbookBuffer(workbookXml(sheet), 'sintetis.xlsx');
    const cells = workbook.sheets[0]?.cells ?? [];
    expect(cells.map((entry) => entry.ref)).toEqual(['A1', 'B1', 'C1', 'E1']);
    expect(cells.find((entry) => entry.ref === 'A1')).toMatchObject({ value: 'PAIDTOKEN', type: 's' });
    expect(cells.find((entry) => entry.ref === 'B1')).toMatchObject({ value: '42', type: 'n' });
    expect(cells.find((entry) => entry.ref === 'C1')).toMatchObject({ value: '3', formula: 'SUM(1,2)' });
    expect(cells.find((entry) => entry.ref === 'E1')).toMatchObject({ value: 'FILLTOKEN', nonDefaultFill: true });
  });

  it('menolak workbook dengan DTD atau entity declaration', async () => {
    const sheet = '<?xml version="1.0"?><!DOCTYPE worksheet [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(sheet), 'dtd.xlsx')).rejects.toThrow(/DTD|entity/i);
  });


  it('menolak relationship target eksternal', async () => {
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(sheet, { externalSheetRelationship: true }), 'external-relationship.xlsx')).rejects.toThrow(/eksternal|external/i);
  });

  it('menolak external hyperlink secara default dan hanya mengizinkannya lewat opsi eksplisit', async () => {
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>';
    const relationships = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.invalid/dokumen" TargetMode="External"/></Relationships>';
    const archive = workbookXml(sheet, { worksheetRelationships: relationships });
    await expect(parseXlsxWorkbookBuffer(archive, 'hyperlink.xlsx')).rejects.toThrow(/eksternal|external/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'hyperlink.xlsx', { allowPassiveExternalHyperlinks: true })).resolves.toMatchObject({ path: 'hyperlink.xlsx' });
  });

  it('tetap menolak external relationship non-hyperlink walaupun opsi hyperlink aktif', async () => {
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>';
    const relationships = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/oleObject" Target="https://example.invalid/object" TargetMode="External"/></Relationships>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(sheet, { worksheetRelationships: relationships }), 'external-object.xlsx', { allowPassiveExternalHyperlinks: true })).rejects.toThrow(/eksternal|external/i);
  });

  it('menegakkan batas merged ranges per sheet', async () => {
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData><mergeCells count="2"><mergeCell ref="A1:B1"/><mergeCell ref="A2:B2"/></mergeCells></worksheet>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(sheet), 'merge-limit.xlsx', { maxMergedRangesPerSheet: 1 })).rejects.toThrow(/merged/i);
  });

  it.each([
    'xl/vbaProject.bin',
    'xl/activeX/activeX1.xml',
    'xl/ctrlProps/ctrlProp1.xml',
    'xl/externalLinks/externalLink1.xml',
    'xl/connections.xml',
    'xl/pivotTables/pivotTable1.xml',
    'xl/queryTables/queryTable1.xml',
    'xl/embeddings/object1.bin'
  ])('menolak part berisiko %s', async (part) => {
    const zip = createZip([{ name: part, data: 'x' }]);
    await expect(parseXlsxWorkbookBuffer(zip, `${part}.xlsx`)).rejects.toThrow(/ditolak|berisiko/i);
  });

  it('menolak path traversal dan entry ZIP duplikat', async () => {
    await expect(parseXlsxWorkbookBuffer(createZip([{ name: '../evil.xml', data: 'x' }]), 'traversal.xlsx')).rejects.toThrow(/traversal|path/i);
    await expect(parseXlsxWorkbookBuffer(createZip([
      { name: 'xl/workbook.xml', data: 'x' },
      { name: 'xl/workbook.xml', data: 'x' }
    ]), 'duplicate.xlsx')).rejects.toThrow(/duplikat/i);
  });

  it('menegakkan batas total cell XML dan sel bermakna', async () => {
    const sheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row></sheetData></worksheet>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(sheet), 'limit.xlsx', { maxXmlCells: 1 })).rejects.toThrow(/cell XML/i);
    await expect(parseXlsxWorkbookBuffer(workbookXml(sheet), 'limit.xlsx', { maxMeaningfulCells: 1 })).rejects.toThrow(/sel bermakna/i);
  });

  it('menegakkan batas sel bermakna kumulatif lintas sheet walaupun tiap sheet di bawah limit per-sheet', async () => {
    const twoCells = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row></sheetData></worksheet>';
    const archive = workbookXml(twoCells, { sheetCount: 2, additionalSheetXml: [twoCells] });
    await expect(parseXlsxWorkbookBuffer(archive, 'per-sheet-pass.xlsx', { maxMeaningfulCells: 100, maxMeaningfulCellsPerSheet: 2 })).resolves.toMatchObject({ path: 'per-sheet-pass.xlsx' });
    await expect(parseXlsxWorkbookBuffer(archive, 'workbook-limit.xlsx', { maxMeaningfulCells: 3, maxMeaningfulCellsPerSheet: 2 })).rejects.toThrow(/sel bermakna/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'sheet-limit.xlsx', { maxMeaningfulCells: 100, maxMeaningfulCellsPerSheet: 1 })).rejects.toThrow(/sel bermakna/i);
  });

  it('menolak XML malformed', async () => {
    await expect(parseXlsxWorkbookBuffer(workbookXml('<worksheet>'), 'malformed.xlsx')).rejects.toThrow(/malformed|XML/i);
  });


  it('menegakkan batas ukuran, entry, row, kolom, string, dan formula', async () => {
    const simpleSheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="2"><c r="B2"><v>1</v></c></row></sheetData></worksheet>';
    const archive = workbookXml(simpleSheet);
    await expect(parseXlsxWorkbookBuffer(archive, 'archive-limit.xlsx', { maxArchiveBytes: archive.length - 1 })).rejects.toThrow(/ukuran/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'total-limit.xlsx', { maxTotalUncompressedBytes: 10 })).rejects.toThrow(/Total dekompresi/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'entry-limit.xlsx', { maxEntryUncompressedBytes: 10 })).rejects.toThrow(/Entry ZIP/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'entries-limit.xlsx', { maxEntries: 1 })).rejects.toThrow(/entry ZIP/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'rows-limit.xlsx', { maxRowsPerSheet: 1 })).rejects.toThrow(/row/i);
    await expect(parseXlsxWorkbookBuffer(archive, 'columns-limit.xlsx', { maxColumnsPerSheet: 1 })).rejects.toThrow(/Kolom/i);

    const longStringSheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(longStringSheet, { sharedStrings: ['abcdef'] }), 'string-limit.xlsx', { maxStringChars: 3 })).rejects.toThrow(/string/i);
    await expect(parseXlsxWorkbookBuffer(workbookXml(longStringSheet, { sharedStrings: ['abcdef'] }), 'shared-count-limit.xlsx', { maxSharedStrings: 0 })).rejects.toThrow(/shared strings/i);

    const formulaSheet = '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><f>SUM(1,2)</f><v>3</v></c></row></sheetData></worksheet>';
    await expect(parseXlsxWorkbookBuffer(workbookXml(formulaSheet), 'formula-limit.xlsx', { maxFormulaChars: 3 })).rejects.toThrow(/formula/i);
  });

  it('menolak ukuran entry ZIP yang tidak cocok dengan isi', async () => {
    const zip = createZip([{ name: 'xl/workbook.xml', data: '<x/>', uncompressedSizeOverride: 100 }]);
    await expect(parseXlsxWorkbookBuffer(zip, 'fake-size.xlsx')).rejects.toThrow();
  });

  it('menghitung ratio dekompresi abnormal sebagai penolakan', async () => {
    const largeSheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><!--${'x'.repeat(100_000)}--></sheetData></worksheet>`;
    await expect(parseXlsxWorkbookBuffer(workbookXml(largeSheet), 'ratio.xlsx', { maxCompressionRatio: 2 })).rejects.toThrow(/rasio|ratio/i);
  });
});
