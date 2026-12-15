import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeCashReportHistory,
  buildCashReportPublicSummary,
  cashReportHistoryParserLimits,
  type CashReportCategoryManifest
} from '../src/server/cash-report-history.js';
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
};

const categoryManifest = JSON.parse(readFileSync(new URL('../src/server/cash-report-category-mapping.json', import.meta.url), 'utf8')) as CashReportCategoryManifest;

export function parseCashReportHistoryCliArgs(args: readonly string[]): CashReportHistoryCliArgs {
  let manifestPath: string | null = null;
  let fallbackYear: number | null = null;
  let allowPassiveExternalHyperlinks = false;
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
    else if (arg === '--allow-passive-external-hyperlinks') allowPassiveExternalHyperlinks = true;
    else if (arg.startsWith('--allow-passive-external-hyperlinks=')) throw new Error('--allow-passive-external-hyperlinks tidak menerima nilai.');
    else if (arg.startsWith('--')) throw new Error(`Argumen tidak dikenal: ${arg.split('=')[0]}.`);
    else workbookPaths.push(arg);
  }
  if (!manifestPath) throw new Error('--manifest wajib diisi dengan path manifest privat di luar repo.');
  if (workbookPaths.length === 0) throw new Error('Minimal satu workbook XLSX privat wajib diberikan.');
  return { workbookPaths, manifestPath, fallbackYear, allowPassiveExternalHyperlinks };
}

export async function runCashReportHistoryDryRun(args: CashReportHistoryCliArgs): Promise<{
  summary: Record<string, unknown>;
  manifestPath: string;
  databaseWrites: 0;
}> {
  const workbookPaths = args.workbookPaths.map((path) => resolvePrivateInputFile(path, 'Workbook sumber'));
  const manifestPath = resolve(args.manifestPath);
  for (const workbookPath of workbookPaths) {
    assertOutsideRepository(workbookPath, 'Workbook sumber');
    assertPrivateFilePermissions(workbookPath, 'Workbook sumber');
  }
  assertPrivateOutputPath(manifestPath, 'Manifest privat');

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
  const analysis = analyzeCashReportHistory({ workbooks: workbookInputs, categoryManifest });
  writePrivateManifest(manifestPath, {
    schemaVersion: 1,
    dryRun: true,
    apply: false,
    databaseWrites: 0,
    categoryManifestVersion: categoryManifest.version,
    parserLimits: { ...cashReportHistoryParserLimits, allowPassiveExternalHyperlinks: args.allowPassiveExternalHyperlinks },
    inputFiles: workbookInputs.map((entry) => ({
      path: entry.workbook.path,
      sha256: entry.workbook.sha256,
      sheetCount: entry.workbook.sheets.length,
      year: entry.year
    })),
    analysis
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
    console.error(`Argumen dry-run laporan kas historis tidak valid: ${message}`);
    process.exitCode = 1;
  }
  if (args) {
    runCashReportHistoryDryRun(args)
      .then((result) => {
        console.log(JSON.stringify(result.summary, null, 2));
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'kesalahan tidak dikenal';
        console.error(`Dry-run laporan kas historis gagal: ${message}`);
        process.exitCode = 1;
      });
  }
}
