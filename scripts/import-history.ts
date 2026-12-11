import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeImportHistory,
  readImportTargetSnapshot,
  type ImportHistoryDryRunResult,
  type ImportSemanticStatus,
  type ImportTargetSnapshot
} from '../src/server/import-history.js';
import { defaultImportHistoryParserLimits, parseXlsxWorkbookFile } from '../src/server/import-history-parser.js';

export type ImportHistoryCliArgs = {
  workbookPaths: string[];
  tokenMappingPath: string;
  manifestPath: string;
  dbPath: string;
};

type PrivateTokenMapping = {
  version?: unknown;
  tokenMapping?: unknown;
  correctionNotePatterns?: unknown;
};

type ValidatedTokenMapping = {
  tokenMapping: Record<string, ImportSemanticStatus>;
  correctionNotePatterns: string[];
};

type FileFingerprint = {
  present: boolean;
  bytes: number | null;
  sha256: string | null;
};

const semanticStatuses = new Set<ImportSemanticStatus>([
  'paid_historical',
  'unpaid',
  'vacant_not_billed',
  'pre_occupancy_not_billed',
  'unknown'
]);

export function parseImportHistoryCliArgs(args: readonly string[]): ImportHistoryCliArgs {
  let tokenMappingPath: string | null = null;
  let manifestPath: string | null = null;
  let dbPath: string | null = null;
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
    if (arg === '--token-mapping') {
      tokenMappingPath = readValue(arg);
    } else if (arg.startsWith('--token-mapping=')) {
      tokenMappingPath = arg.slice('--token-mapping='.length);
    } else if (arg === '--manifest') {
      manifestPath = readValue(arg);
    } else if (arg.startsWith('--manifest=')) {
      manifestPath = arg.slice('--manifest='.length);
    } else if (arg === '--db') {
      dbPath = readValue(arg);
    } else if (arg.startsWith('--db=')) {
      dbPath = arg.slice('--db='.length);
    } else if (arg === '--apply' || arg.startsWith('--apply')) {
      throw new Error('T2 hanya dry-run; mode apply tidak tersedia.');
    } else if (arg.startsWith('--')) {
      throw new Error(`Argumen tidak dikenal: ${arg.split('=')[0]}.`);
    } else {
      workbookPaths.push(arg);
    }
  }

  if (!tokenMappingPath) throw new Error('--token-mapping wajib diisi dengan file mapping privat.');
  if (!manifestPath) throw new Error('--manifest wajib diisi dengan path manifest privat di luar repo.');
  if (!dbPath) throw new Error('--db wajib diisi dengan salinan database target.');
  if (workbookPaths.length === 0) throw new Error('Minimal satu workbook XLSX privat wajib diberikan.');
  return { workbookPaths, tokenMappingPath, manifestPath, dbPath };
}

export function publicDryRunSummary(result: ImportHistoryDryRunResult) {
  const flagCounts: Record<string, number> = {};
  for (const record of result.records) {
    for (const flag of record.flags) {
      flagCounts[flag.code] = (flagCounts[flag.code] ?? 0) + 1;
    }
  }
  return {
    schemaVersion: 1,
    dryRun: true,
    apply: false,
    inputFingerprint: result.inputFingerprint,
    targetFingerprint: result.targetFingerprint,
    snapshot: result.snapshot,
    counts: result.counts,
    sourceControls: result.sourceControls,
    distinctHeld: result.counts.held,
    flagCounts: Object.fromEntries(Object.entries(flagCounts).sort(([left], [right]) => left.localeCompare(right)))
  };
}

export async function runImportHistoryDryRun(args: ImportHistoryCliArgs): Promise<{
  summary: ReturnType<typeof publicDryRunSummary>;
  manifestPath: string;
  noWriteVerified: boolean;
}> {
  const workbookPaths = args.workbookPaths.map((path) => realpathSync(resolve(path)));
  const tokenMappingPath = realpathSync(resolve(args.tokenMappingPath));
  const manifestPath = resolve(args.manifestPath);
  const dbPath = realpathSync(resolve(args.dbPath));
  for (const workbookPath of workbookPaths) {
    assertOutsideRepository(workbookPath, 'Workbook sumber');
    assertPrivateFilePermissions(workbookPath, 'Workbook sumber');
  }
  assertOutsideRepository(tokenMappingPath, 'Mapping token');
  assertPrivateFilePermissions(tokenMappingPath, 'Mapping token');
  assertOutsideRepository(manifestPath, 'Manifest privat');
  assertOutsideRepository(dbPath, 'Salinan database target');
  assertPrivateFilePermissions(dbPath, 'Salinan database target');

  const mapping = readTokenMapping(tokenMappingPath);
  const workbooks = [];
  for (const workbookPath of workbookPaths) {
    workbooks.push(await parseXlsxWorkbookFile(workbookPath));
  }

  const targetBefore = fingerprintDatabaseFiles(dbPath);
  const sqlite = new Database(dbPath, { readonly: true, fileMustExist: true });
  let target: ImportTargetSnapshot;
  try {
    target = readImportTargetSnapshot(sqlite);
  } finally {
    sqlite.close();
  }
  const result = analyzeImportHistory({
    workbooks,
    tokenMapping: mapping.tokenMapping,
    correctionNotePatterns: mapping.correctionNotePatterns,
    target
  });
  const targetAfter = fingerprintDatabaseFiles(dbPath);
  const noWriteVerified = stableStringify(targetBefore) === stableStringify(targetAfter);
  if (!noWriteVerified) {
    throw new Error('Verifikasi no-write database target gagal; manifest tidak ditulis.');
  }

  const generatedAt = new Date().toISOString();
  writePrivateManifest(manifestPath, {
    schemaVersion: 1,
    generatedAt,
    dryRun: true,
    apply: false,
    parserLimits: defaultImportHistoryParserLimits,
    inputFiles: workbooks.map((workbook) => ({
      path: workbook.path,
      sha256: workbook.sha256,
      sheetCount: workbook.sheets.length
    })),
    tokenMappingPath,
    targetDatabase: {
      path: dbPath,
      before: targetBefore,
      after: targetAfter,
      noWriteVerified
    },
    result
  });
  return {
    summary: publicDryRunSummary(result),
    manifestPath,
    noWriteVerified
  };
}

function readTokenMapping(path: string): ValidatedTokenMapping {
  let parsed: PrivateTokenMapping;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as PrivateTokenMapping;
  } catch {
    throw new Error('File mapping token privat tidak dapat dibaca atau bukan JSON valid.');
  }
  if (!parsed || typeof parsed !== 'object' || parsed.tokenMapping === null || typeof parsed.tokenMapping !== 'object' || Array.isArray(parsed.tokenMapping)) {
    throw new Error('File mapping token privat tidak memiliki object tokenMapping.');
  }
  const tokenMapping: Record<string, ImportSemanticStatus> = {};
  const normalizedSeen = new Set<string>();
  for (const [key, value] of Object.entries(parsed.tokenMapping as Record<string, unknown>)) {
    const normalized = key.trim().replace(/\s+/g, ' ').toUpperCase();
    if (normalized === '' || key !== normalized || normalizedSeen.has(normalized)) {
      throw new Error('Key token mapping privat harus ternormalisasi dan unik.');
    }
    if (typeof value !== 'string' || !semanticStatuses.has(value as ImportSemanticStatus) || value === 'unknown') {
      throw new Error('Nilai token mapping privat tidak valid.');
    }
    normalizedSeen.add(normalized);
    tokenMapping[key] = value as ImportSemanticStatus;
  }
  const correctionNotePatterns = parsed.correctionNotePatterns === undefined ? [] : parsed.correctionNotePatterns;
  if (!Array.isArray(correctionNotePatterns) || correctionNotePatterns.some((pattern) => typeof pattern !== 'string' || pattern.length === 0)) {
    throw new Error('correctionNotePatterns privat harus berupa array string.');
  }
  for (const pattern of correctionNotePatterns as string[]) {
    try {
      new RegExp(pattern, 'i');
    } catch {
      throw new Error('correctionNotePatterns privat berisi regex tidak valid.');
    }
  }
  return { tokenMapping, correctionNotePatterns: correctionNotePatterns as string[] };
}

function repositoryRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

function assertOutsideRepository(path: string, label: string): void {
  const root = repositoryRoot();
  const rel = relative(root, path);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`${label} harus berada di luar repo/CI.`);
  }
}


function assertPrivateFilePermissions(path: string, label: string): void {
  if ((statSync(path).mode & 0o077) !== 0) {
    throw new Error(`${label} harus memakai permission privat 600/700 tanpa akses group/other.`);
  }
}

function writePrivateManifest(path: string, payload: unknown): void {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  if (existsSync(path)) {
    throw new Error('Manifest privat sudah ada; pilih path baru agar jejak dry-run tidak tertimpa.');
  }
  const temporaryPath = join(directory, `.${basename(path)}.${process.pid}.tmp`);
  try {
    writeFileSync(temporaryPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    chmodSync(temporaryPath, 0o600);
    renameSync(temporaryPath, path);
    chmodSync(path, 0o600);
  } finally {
    if (existsSync(temporaryPath)) rmSync(temporaryPath, { force: true });
  }
}

function fingerprintDatabaseFiles(dbPath: string): Record<string, FileFingerprint> {
  return Object.fromEntries(['', '-wal', '-shm'].map((suffix) => {
    const path = `${dbPath}${suffix}`;
    if (!existsSync(path)) return [suffix || 'main', { present: false, bytes: null, sha256: null }];
    const data = readFileSync(path);
    return [suffix || 'main', {
      present: true,
      bytes: statSync(path).size,
      sha256: createHash('sha256').update(data).digest('hex')
    }];
  }));
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
  return `{${entries.join(',')}}`;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  runImportHistoryDryRun(parseImportHistoryCliArgs(process.argv.slice(2)))
    .then(({ summary }) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : 'kesalahan tidak dikenal';
      console.error(`Dry-run impor historis gagal: ${message}`);
      process.exitCode = 1;
    });
}
