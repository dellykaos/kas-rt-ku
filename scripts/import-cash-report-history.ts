import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeCashReportHistory,
  buildCashReportPublicSummary,
  cashReportHistoryParserLimits,
  type CashReportCategoryManifest
} from '../src/server/cash-report-history.js';
import {
  applyCashReportHistory,
  cashReportHistoryResultFingerprint,
  createCashReportHistoryManifestDraft,
  type CashReportHistoryManifest
} from '../src/server/cash-report-history-apply.js';
import { parseXlsxWorkbookFile } from '../src/server/import-history-parser.js';
import {
  assertOutsideRepository,
  assertPrivateFilePermissions,
  assertPrivateOutputPath,
  resolvePrivateInputFile,
  writePrivateManifest
} from './import-history.js';

export type CashReportHistoryCliArgs = {
  workbookPaths: string[];
  manifestPath: string;
  fallbackYear: number | null;
  allowPassiveExternalHyperlinks: boolean;
  dbPath: string | null;
  apply: boolean;
  operatorLabel: string | null;
};

const categoryManifest = JSON.parse(readFileSync(new URL('../src/server/cash-report-category-mapping.json', import.meta.url), 'utf8')) as CashReportCategoryManifest;

export function parseCashReportHistoryCliArgs(args: readonly string[]): CashReportHistoryCliArgs {
  let manifestPath: string | null = null;
  let fallbackYear: number | null = null;
  let allowPassiveExternalHyperlinks = false;
  let dbPath: string | null = null;
  let apply = false;
  let operatorLabel: string | null = null;
  const workbookPaths: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') continue;
    const readValue = (flag: string): string => {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${flag} wajib diisi.`);
      index += 1;
      return value;
    };
    if (arg === '--manifest') manifestPath = readValue(arg);
    else if (arg.startsWith('--manifest=')) manifestPath = arg.slice('--manifest='.length);
    else if (arg === '--year') fallbackYear = parseYear(readValue(arg));
    else if (arg.startsWith('--year=')) fallbackYear = parseYear(arg.slice('--year='.length));
    else if (arg === '--db') dbPath = readValue(arg);
    else if (arg.startsWith('--db=')) dbPath = arg.slice('--db='.length);
    else if (arg === '--operator') operatorLabel = readValue(arg);
    else if (arg.startsWith('--operator=')) operatorLabel = arg.slice('--operator='.length);
    else if (arg === '--apply') apply = true;
    else if (arg.startsWith('--apply=')) throw new Error('--apply tidak menerima nilai.');
    else if (arg === '--allow-passive-external-hyperlinks') allowPassiveExternalHyperlinks = true;
    else if (arg.startsWith('--allow-passive-external-hyperlinks=')) throw new Error('--allow-passive-external-hyperlinks tidak menerima nilai.');
    else if (arg.startsWith('--')) throw new Error(`Argumen tidak dikenal: ${arg.split('=')[0]}.`);
    else workbookPaths.push(arg);
  }
  if (!manifestPath) throw new Error('--manifest wajib diisi dengan path manifest privat di luar repo.');
  if (workbookPaths.length === 0) throw new Error('Minimal satu workbook XLSX privat wajib diberikan.');
  if (apply && !dbPath) throw new Error('--db wajib diisi untuk apply.');
  if (apply && (!operatorLabel || operatorLabel.trim().length < 2)) throw new Error('--operator wajib diisi untuk apply.');
  if (!apply && dbPath) throw new Error('--db hanya dipakai bersama --apply.');
  if (!apply && operatorLabel) throw new Error('--operator hanya dipakai bersama --apply.');
  return { workbookPaths, manifestPath, fallbackYear, allowPassiveExternalHyperlinks, dbPath, apply, operatorLabel };
}

export async function runCashReportHistoryDryRun(args: CashReportHistoryCliArgs): Promise<{
  summary: Record<string, unknown>;
  manifestPath: string;
  databaseWrites: 0;
}> {
  const { workbookInputs, manifestPath } = await readWorkbookInputs(args);
  assertPrivateOutputPath(manifestPath, 'Manifest privat');
  const analysis = analyzeCashReportHistory({ workbooks: workbookInputs, categoryManifest });
  writePrivateManifest(manifestPath, {
    ...createCashReportHistoryManifestDraft(analysis),
    parserLimits: { ...cashReportHistoryParserLimits, allowPassiveExternalHyperlinks: args.allowPassiveExternalHyperlinks },
    inputFiles: workbookInputs.map((entry) => ({
      path: entry.workbook.path,
      sha256: entry.workbook.sha256,
      sheetCount: entry.workbook.sheets.length,
      year: entry.year
    }))
  });
  return {
    summary: {
      schemaVersion: 1,
      dryRun: true,
      apply: false,
      databaseWrites: 0,
      workbookCount: workbookInputs.length,
      ...buildCashReportPublicSummary(analysis)
    },
    manifestPath,
    databaseWrites: 0
  };
}

export async function runCashReportHistoryApply(args: CashReportHistoryCliArgs): Promise<{
  schemaVersion: 1;
  dryRun: false;
  apply: true;
  status: 'applied' | 'replayed';
  batchId: string;
  insertedPeriodCount: number;
  insertedRowCount: number;
  excludedRowCount: number;
  insertedDetailRowCount: number;
}> {
  if (!args.apply) throw new Error('runCashReportHistoryApply memerlukan args apply.');
  if (!args.operatorLabel || !args.dbPath) throw new Error('Apply memerlukan --db dan --operator.');
  const { workbookInputs, manifestPath } = await readWorkbookInputs(args);
  const dbPath = resolvePrivateInputFile(args.dbPath, 'Database target apply');
  assertOutsideRepository(dbPath, 'Database target apply');
  assertPrivateFilePermissions(dbPath, 'Database target apply');
  let manifest: CashReportHistoryManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as CashReportHistoryManifest;
  } catch {
    throw new Error('Manifest privat tidak dapat dibaca atau bukan JSON valid.');
  }
  if (manifest.approval?.operatorLabel !== args.operatorLabel) {
    throw new Error('Operator CLI tidak cocok dengan approval manifest.');
  }
  const analysis = analyzeCashReportHistory({ workbooks: workbookInputs, categoryManifest });
  const sqlite = new Database(dbPath, { fileMustExist: true });
  try {
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');
    const result = applyCashReportHistory({
      sqlite,
      manifest,
      inputFingerprint: analysis.inputFingerprint,
      resultFingerprint: cashReportHistoryResultFingerprint(analysis)
    });
    return {
      schemaVersion: 1,
      dryRun: false,
      apply: true,
      ...result
    };
  } finally {
    sqlite.close();
  }
}

async function readWorkbookInputs(args: CashReportHistoryCliArgs): Promise<{
  workbookInputs: Array<{ workbook: Awaited<ReturnType<typeof parseXlsxWorkbookFile>>; year: number }>;
  manifestPath: string;
}> {
  const workbookPaths = args.workbookPaths.map((path) => resolvePrivateInputFile(path, 'Workbook sumber'));
  const manifestPath = resolve(args.manifestPath);
  for (const workbookPath of workbookPaths) {
    assertOutsideRepository(workbookPath, 'Workbook sumber');
    assertPrivateFilePermissions(workbookPath, 'Workbook sumber');
  }
  const workbookInputs = [];
  for (const workbookPath of workbookPaths) {
    const workbook = await parseXlsxWorkbookFile(workbookPath, {
      ...cashReportHistoryParserLimits,
      allowPassiveExternalHyperlinks: args.allowPassiveExternalHyperlinks
    });
    workbookInputs.push({
      workbook,
      year: inferWorkbookYear(workbookPath, args.fallbackYear)
    });
  }
  return { workbookInputs, manifestPath };
}

function inferWorkbookYear(path: string, fallbackYear: number | null): number {
  const matches = [...basename(path).matchAll(/(?:^|\D)(20\d{2})(?:\D|$)/g)].map((match) => Number(match[1]));
  if (matches.length > 0) return matches[matches.length - 1];
  if (fallbackYear !== null) return fallbackYear;
  throw new Error('Tahun workbook tidak dapat diinfer dari nama file; gunakan --year.');
}

function parseYear(raw: string): number {
  const year = Number(raw);
  if (!Number.isInteger(year) || year < 2024 || year > 2026) throw new Error('--year harus berupa tahun 2024 sampai 2026.');
  return year;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  let args: CashReportHistoryCliArgs | null = null;
  try {
    args = parseCashReportHistoryCliArgs(process.argv.slice(2));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'kesalahan tidak dikenal';
    console.error(`Argumen laporan kas historis tidak valid: ${message}`);
    process.exitCode = 1;
  }
  if (args) {
    const run = args.apply ? runCashReportHistoryApply(args) : runCashReportHistoryDryRun(args);
    run
      .then((result) => {
        console.log(JSON.stringify('summary' in result ? result.summary : result, null, 2));
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'kesalahan tidak dikenal';
        console.error(`${args.apply ? 'Apply' : 'Dry-run'} laporan kas historis gagal: ${message}`);
        process.exitCode = 1;
      });
  }
}
