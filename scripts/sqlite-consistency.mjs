#!/usr/bin/env node
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const packageJsonPath = existsSync('/app/package.json')
  ? '/app/package.json'
  : new URL('../package.json', import.meta.url);
const require = createRequire(packageJsonPath);
const Database = require('better-sqlite3');

function fail(message) {
  console.error(message);
  process.exit(2);
}

function quotedIdentifier(name) {
  return `"${name.replaceAll('"', '""')}"`;
}

function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function integrityRows(db) {
  return db.prepare('PRAGMA integrity_check').all().map((row) => row.integrity_check);
}

function assertIntegrity(db, path) {
  const rows = integrityRows(db);
  if (rows.length !== 1 || rows[0] !== 'ok') {
    throw new Error(`integrity_check gagal untuk ${path}: ${rows.join('; ')}`);
  }
}

function tableCounts(db) {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => {
      const count = db.prepare(`SELECT count(*) AS count FROM ${quotedIdentifier(row.name)}`).get().count;
      return { name: row.name, count };
    });
}

function verify(path) {
  if (!existsSync(path)) {
    throw new Error(`Database tidak ditemukan: ${path}`);
  }
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    assertIntegrity(db, path);
    const tables = tableCounts(db);
    return {
      integrity: 'ok',
      dbFileSha256: sha256File(path),
      tableCount: tables.length,
      tables
    };
  } finally {
    db.close();
  }
}

function vacuum(sourcePath, targetPath) {
  if (!existsSync(sourcePath)) {
    throw new Error(`Database sumber tidak ditemukan: ${sourcePath}`);
  }
  if (existsSync(targetPath)) {
    throw new Error(`Target VACUUM sudah ada: ${targetPath}`);
  }
  const db = new Database(sourcePath, { fileMustExist: true });
  let sourceTables;
  try {
    assertIntegrity(db, sourcePath);
    sourceTables = tableCounts(db);
    db.exec(`VACUUM INTO ${sqlString(targetPath)}`);
  } finally {
    db.close();
  }
  const targetReport = verify(targetPath);
  if (JSON.stringify(targetReport.tables) !== JSON.stringify(sourceTables)) {
    throw new Error('Hitung tabel hasil VACUUM tidak sama dengan database sumber');
  }
}

try {
  const [command, first, second] = process.argv.slice(2);
  if (command === 'verify' && first && !second) {
    process.stdout.write(`${JSON.stringify(verify(first))}\n`);
  } else if (command === 'vacuum' && first && second) {
    vacuum(first, second);
  } else {
    fail('Pemakaian: sqlite-consistency.mjs verify <db> | vacuum <source.db> <target.db>');
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
