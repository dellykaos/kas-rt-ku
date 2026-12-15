import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { fromBufferPromise, type Entry, type ZipFile } from 'yauzl';
import type { ParsedXlsxCell, ParsedXlsxSheet, ParsedXlsxWorkbook } from './import-history.js';

export type ImportHistoryParserLimits = {
  maxArchiveBytes: number;
  maxTotalUncompressedBytes: number;
  maxCompressionRatio: number;
  maxEntries: number;
  maxEntryUncompressedBytes: number;
  maxSheets: number;
  maxColumnsPerSheet: number;
  maxRowsPerSheet: number;
  maxSharedStrings: number;
  maxStringChars: number;
  maxFormulaChars: number;
  maxXmlCells: number;
  maxMeaningfulCells: number;
  maxMeaningfulCellsPerSheet?: number;
  maxMergedRangesPerSheet?: number;
  allowPassiveExternalHyperlinks?: boolean;
};

export const defaultImportHistoryParserLimits: ImportHistoryParserLimits = {
  maxArchiveBytes: 25 * 1024 * 1024,
  maxTotalUncompressedBytes: 64 * 1024 * 1024,
  maxCompressionRatio: 25,
  maxEntries: 256,
  maxEntryUncompressedBytes: 16 * 1024 * 1024,
  maxSheets: 32,
  maxColumnsPerSheet: 128,
  maxRowsPerSheet: 5_000,
  maxSharedStrings: 20_000,
  maxStringChars: 1_024,
  maxFormulaChars: 512,
  maxXmlCells: 400_000,
  maxMeaningfulCells: 20_000,
  maxMergedRangesPerSheet: 256,
  allowPassiveExternalHyperlinks: false
};

type ZipEntryData = {
  entry: Entry;
  data: Buffer;
  xmlCellCount: number;
};

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: false
});

export async function parseXlsxWorkbookFile(path: string, limits: Partial<ImportHistoryParserLimits> = {}): Promise<ParsedXlsxWorkbook> {
  const buffer = await readFile(path);
  return parseXlsxWorkbookBuffer(buffer, path, limits);
}

export async function parseXlsxWorkbookBuffer(
  buffer: Buffer,
  sourceName: string,
  overrides: Partial<ImportHistoryParserLimits> = {}
): Promise<ParsedXlsxWorkbook> {
  const limits = { ...defaultImportHistoryParserLimits, ...overrides };
  if (buffer.length > limits.maxArchiveBytes) {
    throw new Error('Archive XLSX melebihi batas ukuran.');
  }
  const zip = await openZip(buffer);
  try {
    const entries = await readZipEntries(zip, buffer.length, limits);
    const workbookEntry = entries.get('xl/workbook.xml');
    const workbookRelsEntry = entries.get('xl/_rels/workbook.xml.rels');
    if (!workbookEntry || !workbookRelsEntry) {
      throw new Error('Workbook XLSX tidak memiliki workbook.xml atau relationships.');
    }
    for (const [name, entry] of entries) {
      if (name.endsWith('.xml') || name.endsWith('.rels')) {
        assertSafeXml(entry.data.toString('utf8'), name);
      }
      if (name.endsWith('.rels')) {
        assertNoExternalRelationships(parseXml(entry.data.toString('utf8'), name), name, limits.allowPassiveExternalHyperlinks === true);
      }
    }

    const sharedStrings = parseSharedStrings(entries.get('xl/sharedStrings.xml')?.data, limits);
    const styles = parseStyles(entries.get('xl/styles.xml')?.data);
    const workbookXml = parseXml(workbookEntry.data.toString('utf8'), 'xl/workbook.xml');
    const relsXml = parseXml(workbookRelsEntry.data.toString('utf8'), 'xl/_rels/workbook.xml.rels');
    const sheetSpecs = workbookSheetSpecs(workbookXml, relsXml);
    if (sheetSpecs.length > limits.maxSheets) {
      throw new Error('Jumlah sheet melebihi batas parser.');
    }

    const sheets: ParsedXlsxSheet[] = [];
    let meaningfulCells = 0;
    for (const [index, spec] of sheetSpecs.entries()) {
      const entry = entries.get(spec.path);
      if (!entry) {
        throw new Error(`Worksheet ${spec.name} tidak ditemukan dalam archive.`);
      }
      const sheet = parseWorksheet(entry, spec.name, index + 1, sharedStrings, styles, limits);
      if (limits.maxMeaningfulCellsPerSheet !== undefined && sheet.cells.length > limits.maxMeaningfulCellsPerSheet) {
        throw new Error('Jumlah sel bermakna per sheet melebihi batas parser.');
      }
      meaningfulCells += sheet.cells.length;
      if (meaningfulCells > limits.maxMeaningfulCells) {
        throw new Error('Jumlah sel bermakna melebihi batas parser.');
      }
      sheets.push(sheet);
    }
    return {
      path: sourceName,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      sheets
    };
  } finally {
    zip.close();
  }
}

async function openZip(buffer: Buffer): Promise<ZipFile> {
  return fromBufferPromise(buffer, { validateEntrySizes: true, strictFileNames: true });
}

async function readZipEntries(zip: ZipFile, archiveBytes: number, limits: ImportHistoryParserLimits): Promise<Map<string, ZipEntryData>> {
  const entries = new Map<string, ZipEntryData>();
  let entryCount = 0;
  let totalUncompressed = 0;
  let totalXmlCells = 0;
  for await (const entry of zip.eachEntry()) {
    entryCount += 1;
    if (entryCount > limits.maxEntries) throw new Error('Jumlah entry ZIP melebihi batas.');
    assertSafeEntry(entry);
    if (entries.has(entry.fileName)) throw new Error('Entry ZIP duplikat ditolak.');
    if (entry.fileName.endsWith('/')) continue;
    if (entry.uncompressedSize > limits.maxEntryUncompressedBytes) {
      throw new Error('Entry ZIP melebihi batas ukuran dekompresi.');
    }
    const data = await readEntryLimited(zip, entry, limits);
    totalUncompressed += data.data.length;
    totalXmlCells += data.xmlCellCount;
    if (totalUncompressed > limits.maxTotalUncompressedBytes) {
      throw new Error('Total dekompresi ZIP melebihi batas.');
    }
    if (totalXmlCells > limits.maxXmlCells) {
      throw new Error('Total cell XML melebihi batas parser.');
    }
    entries.set(entry.fileName, data);
  }
  if (archiveBytes > 0 && totalUncompressed / archiveBytes > limits.maxCompressionRatio) {
    throw new Error('Rasio dekompresi ZIP abnormal.');
  }
  return entries;
}

function assertSafeEntry(entry: Entry): void {
  const name = entry.fileName;
  if (entry.isEncrypted()) throw new Error('Entry ZIP terenkripsi ditolak.');
  if (name.startsWith('/') || name.startsWith('\\') || name.includes('\\') || name.split('/').includes('..')) {
    throw new Error('Path traversal pada entry ZIP ditolak.');
  }
  const lower = name.toLowerCase();
  if (
    lower.includes('vbaproject')
    || lower.includes('/activex/')
    || lower.startsWith('xl/activex/')
    || lower.includes('/ctrlprops/')
    || lower.startsWith('xl/ctrlprops/')
    || lower.startsWith('xl/externalLinks/'.toLowerCase())
    || lower === 'xl/connections.xml'
    || lower.startsWith('xl/pivottables/')
    || lower.startsWith('xl/querytables/')
    || lower.startsWith('xl/embeddings/')
  ) {
    throw new Error(`Part XLSX berisiko ditolak: ${lower.split('/')[0]}/…`);
  }
}

async function readEntryLimited(zip: ZipFile, entry: Entry, limits: ImportHistoryParserLimits): Promise<ZipEntryData> {
  const stream = await zip.openReadStreamPromise(entry);
  const chunks: Buffer[] = [];
  let total = 0;
  let xmlCellCount = 0;
  let scanTail = '';
  for await (const chunk of stream) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += part.length;
    if (total > limits.maxEntryUncompressedBytes) {
      throw new Error('Entry ZIP melebihi batas ukuran dekompresi.');
    }
    const scanText = scanTail + part.toString('latin1');
    const matches = scanText.match(/<(?:[A-Za-z_][\w.-]*:)?c(?=[\s/>])/g);
    xmlCellCount += matches?.length ?? 0;
    if (xmlCellCount > limits.maxXmlCells) {
      throw new Error('Total cell XML melebihi batas parser.');
    }
    scanTail = scanText.slice(-64);
    chunks.push(part);
  }
  return { entry, data: Buffer.concat(chunks), xmlCellCount };
}

function assertSafeXml(xml: string, name: string): void {
  if (/<!doctype/i.test(xml) || /<!entity/i.test(xml)) {
    throw new Error(`DTD/entity declaration ditolak pada ${name}.`);
  }
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    throw new Error(`XML malformed pada ${name}.`);
  }
}


function assertNoExternalRelationships(parsed: unknown, name: string, allowPassiveExternalHyperlinks: boolean): void {
  const relationships = asArray(objectAt(objectAt(parsed).Relationships).Relationship);
  for (const relationship of relationships) {
    if ((attr(relationship, 'TargetMode') ?? '').toLowerCase() !== 'external') continue;
    const type = (attr(relationship, 'Type') ?? '').toLowerCase();
    if (allowPassiveExternalHyperlinks && type.endsWith('/hyperlink')) continue;
    throw new Error(`Relationship eksternal ditolak pada ${name}.`);
  }
}

function parseXml(xml: string, name: string): unknown {
  assertSafeXml(xml, name);
  return xmlParser.parse(xml);
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function objectAt(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function attr(node: unknown, name: string): string | undefined {
  const value = objectAt(node)[`@_${name}`];
  return value === undefined ? undefined : String(value);
}

function textContent(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map((entry) => textContent(entry)).join('');
  const object = objectAt(value);
  if (object['#text'] !== undefined) return textContent(object['#text']);
  if (object.t !== undefined) return textContent(object.t);
  if (object.r !== undefined) return textContent(object.r);
  return '';
}

function parseSharedStrings(data: Buffer | undefined, limits: ImportHistoryParserLimits): string[] {
  if (!data) return [];
  const parsed = parseXml(data.toString('utf8'), 'xl/sharedStrings.xml');
  const items = asArray(objectAt(objectAt(parsed).sst).si);
  if (items.length > limits.maxSharedStrings) throw new Error('Jumlah shared strings melebihi batas parser.');
  return items.map((item) => {
    const value = textContent(item);
    if (value.length > limits.maxStringChars) throw new Error('Panjang string melebihi batas parser.');
    return value;
  });
}

type StyleInfo = {
  nonDefaultFillByStyleIndex: readonly boolean[];
};

function parseStyles(data: Buffer | undefined): StyleInfo {
  if (!data) return { nonDefaultFillByStyleIndex: [] };
  const parsed = parseXml(data.toString('utf8'), 'xl/styles.xml');
  const stylesheet = objectAt(parsed).styleSheet;
  const fills = asArray(objectAt(objectAt(stylesheet).fills).fill);
  const xfs = asArray(objectAt(objectAt(stylesheet).cellXfs).xf);
  return {
    nonDefaultFillByStyleIndex: xfs.map((xf) => {
      const fillId = Number(attr(xf, 'fillId') ?? 0);
      if (!Number.isInteger(fillId) || fillId < 0) return false;
      if (fillId >= 2) return true;
      const fill = fills[fillId];
      const pattern = attr(objectAt(fill).patternFill, 'patternType') ?? 'none';
      return pattern !== 'none' && pattern !== 'gray125';
    })
  };
}

function workbookSheetSpecs(workbookXml: unknown, relsXml: unknown): { name: string; path: string }[] {
  const sheetNodes = asArray(objectAt(objectAt(objectAt(workbookXml).workbook).sheets).sheet);
  const relationshipsRoot = objectAt(objectAt(relsXml).Relationships);
  const relationships = asArray(relationshipsRoot.Relationship);
  const relTargets = new Map<string, string>();
  for (const relationship of relationships) {
    const id = attr(relationship, 'Id');
    const target = attr(relationship, 'Target');
    if (id && target) relTargets.set(id, normalizeWorkbookTarget(target));
  }
  const seenPaths = new Set<string>();
  return sheetNodes.map((sheet, index) => {
    const name = attr(sheet, 'name') ?? `Sheet${index + 1}`;
    const relId = attr(sheet, 'id');
    const path = relId ? relTargets.get(relId) : undefined;
    if (!path) throw new Error(`Worksheet ${name} tidak memiliki relationship target.`);
    if (seenPaths.has(path)) throw new Error('Worksheet target duplikat ditolak.');
    seenPaths.add(path);
    return { name, path };
  });
}

function normalizeWorkbookTarget(target: string): string {
  const withoutLeadingSlash = target.replace(/^\/+/, '');
  return withoutLeadingSlash.startsWith('xl/') ? withoutLeadingSlash : `xl/${withoutLeadingSlash}`;
}

function parseWorksheet(
  entry: ZipEntryData,
  sheetName: string,
  sheetIndex: number,
  sharedStrings: readonly string[],
  styles: StyleInfo,
  limits: ImportHistoryParserLimits
): ParsedXlsxSheet {
  const parsed = parseXml(entry.data.toString('utf8'), `worksheet ${sheetName}`);
  const worksheet = objectAt(parsed).worksheet;
  const mergeCount = asArray(objectAt(objectAt(worksheet).mergeCells).mergeCell).length;
  if (mergeCount > (limits.maxMergedRangesPerSheet ?? 256)) throw new Error(`Jumlah merged ranges pada sheet ${sheetName} melebihi batas parser.`);
  const rows = asArray(objectAt(objectAt(worksheet).sheetData).row);
  if (rows.length > limits.maxRowsPerSheet) throw new Error(`Jumlah row XML pada sheet ${sheetName} melebihi batas parser.`);
  const cells: ParsedXlsxCell[] = [];
  for (const rowNode of rows) {
    const rowNumber = Number(attr(rowNode, 'r'));
    if (!Number.isInteger(rowNumber) || rowNumber < 1 || rowNumber > limits.maxRowsPerSheet) {
      throw new Error(`Nomor row pada sheet ${sheetName} melebihi batas parser.`);
    }
    for (const cellNode of asArray(objectAt(rowNode).c)) {
      const ref = attr(cellNode, 'r');
      if (!ref) throw new Error(`Sel tanpa referensi pada sheet ${sheetName} ditolak.`);
      const column = columnNumber(ref);
      if (column < 1 || column > limits.maxColumnsPerSheet) {
        throw new Error(`Kolom pada sheet ${sheetName} melebihi batas parser.`);
      }
      const type = attr(cellNode, 't') ?? 'n';
      const formulaNode = objectAt(cellNode).f;
      const formula = formulaNode === undefined ? null : textContent(formulaNode);
      if (formula !== null && formula.length > limits.maxFormulaChars) {
        throw new Error('Panjang formula melebihi batas parser.');
      }
      let value: string | null = null;
      const valueNode = objectAt(cellNode).v;
      if (valueNode !== undefined) {
        const rawValue = textContent(valueNode);
        if (type === 's') {
          const sharedIndex = Number(rawValue);
          if (!Number.isInteger(sharedIndex) || sharedIndex < 0 || sharedIndex >= sharedStrings.length) {
            throw new Error(`Shared string index invalid pada sheet ${sheetName}.`);
          }
          value = sharedStrings[sharedIndex];
        } else {
          value = rawValue;
        }
      } else if (type === 'inlineStr') {
        value = textContent(objectAt(cellNode).is);
      }
      if (value !== null && value.length > limits.maxStringChars) {
        throw new Error('Panjang string melebihi batas parser.');
      }
      if (value === null && formula === null) continue;
      const styleIndexValue = attr(cellNode, 's');
      const styleIndex = styleIndexValue === undefined ? null : Number(styleIndexValue);
      cells.push({
        ref,
        row: rowNumber,
        column,
        type,
        value,
        formula,
        styleIndex,
        nonDefaultFill: styleIndex !== null && Boolean(styles.nonDefaultFillByStyleIndex[styleIndex])
      });
    }
  }
  return { index: sheetIndex, name: sheetName, cells };
}

function columnNumber(ref: string): number {
  const match = /^([A-Z]+)\d+$/.exec(ref);
  if (!match) return 0;
  let result = 0;
  for (const letter of match[1]) {
    result = result * 26 + letter.charCodeAt(0) - 64;
  }
  return result;
}
