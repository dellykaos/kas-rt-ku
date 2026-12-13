import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import Database from 'better-sqlite3';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../db/index.js';
import * as schema from '../db/schema.js';
import { sessions, settings, users } from '../db/schema.js';
import { validatePassphrase } from '../auth/passphrase-policy.js';

const defaultRecoveryUsername = 'bendahara';

type UserRow = typeof users.$inferSelect;
type Queryable = Pick<AppDatabase, 'select'>;

export type ResetOptions = {
  username?: string;
  recoverBendahara?: boolean;
};

export class ResetPassphraseError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = 'ResetPassphraseError';
    this.exitCode = exitCode;
  }
}

function canonicalUsername(username: string): string {
  return username.trim().toLowerCase();
}

function userByUsername(db: Queryable, username: string): UserRow | null {
  const canonical = canonicalUsername(username);
  return db.select().from(users).where(sql`lower(${users.username}) = ${canonical}`).get() ?? null;
}

function activeBendaharaCount(db: Queryable): number {
  return db.select({ id: users.id }).from(users)
    .where(and(eq(users.role, 'bendahara'), eq(users.isActive, true)))
    .all().length;
}

function assertNotDemo(db: Queryable): void {
  const demoMode = db.select({ value: settings.value }).from(settings).where(eq(settings.key, 'demo_mode')).get();
  if (demoMode?.value === '1') {
    throw new ResetPassphraseError('Reset passphrase tidak tersedia untuk database mode demo. Untuk memulai ulang database demo, jalankan pnpm seed:demo -- --force.');
  }
}

function readTarget(db: Queryable, options: ResetOptions): UserRow {
  assertNotDemo(db);
  const username = canonicalUsername(options.username ?? defaultRecoveryUsername);
  const target = userByUsername(db, username);
  if (!target) {
    throw new ResetPassphraseError(`User '${username}' tidak ditemukan. Reset tidak pernah membuat user baru.`);
  }
  const activeBendahara = activeBendaharaCount(db);
  if (options.recoverBendahara && activeBendahara > 0) {
    throw new ResetPassphraseError('--recover-bendahara hanya boleh dipakai ketika tidak ada Bendahara aktif.');
  }
  return target;
}

export async function performPassphraseReset(
  db: AppDatabase,
  passphrase: string,
  repeatedPassphrase: string,
  options: ResetOptions = {}
): Promise<void> {
  if (passphrase !== repeatedPassphrase) {
    throw new ResetPassphraseError('Passphrase tidak sama.');
  }
  const validationError = validatePassphrase(passphrase);
  if (validationError) {
    throw new ResetPassphraseError(validationError);
  }
  const initialTarget = readTarget(db, options);

  let passphraseHash: string;
  try {
    passphraseHash = await argon2.hash(passphrase, { type: argon2.argon2id });
  } catch {
    throw new ResetPassphraseError('Passphrase tidak dapat diproses. Coba lagi.');
  }

  const outcome = db.transaction((tx) => {
    try {
      assertNotDemo(tx);
    } catch {
      return 'demo' as const;
    }
    const currentTarget = userByUsername(tx, options.username ?? defaultRecoveryUsername);
    if (!currentTarget || currentTarget.id !== initialTarget.id) {
      return 'missing' as const;
    }
    const activeBendahara = activeBendaharaCount(tx);
    if (options.recoverBendahara && activeBendahara > 0) {
      return 'recover-conflict' as const;
    }
    const updated = tx.update(users)
      .set({
        passphraseHash,
        authVersion: currentTarget.authVersion + 1,
        ...(options.recoverBendahara ? { role: 'bendahara' as const, isActive: true } : {})
      })
      .where(and(
        eq(users.id, currentTarget.id),
        eq(users.passphraseHash, initialTarget.passphraseHash),
        eq(users.authVersion, initialTarget.authVersion)
      ))
      .run();
    if (updated.changes !== 1) {
      return 'conflict' as const;
    }
    tx.delete(sessions).where(eq(sessions.userId, currentTarget.id)).run();
    return 'ok' as const;
  }, { behavior: 'immediate' });

  if (outcome === 'conflict') {
    throw new ResetPassphraseError('Passphrase atau role berubah saat reset berjalan. Ulangi perintah.');
  }
  if (outcome === 'missing') {
    throw new ResetPassphraseError('User target tidak ditemukan. Reset tidak pernah membuat user baru.');
  }
  if (outcome === 'recover-conflict') {
    throw new ResetPassphraseError('--recover-bendahara hanya boleh dipakai ketika tidak ada Bendahara aktif.');
  }
  if (outcome === 'demo') {
    throw new ResetPassphraseError('Reset passphrase tidak tersedia untuk database mode demo. Untuk memulai ulang database demo, jalankan pnpm seed:demo -- --force.');
  }

  const updatedUser = db.select().from(users).where(eq(users.id, initialTarget.id)).get();
  if (!updatedUser) {
    throw new ResetPassphraseError('Reset passphrase tidak dapat diverifikasi. Coba lagi.');
  }
  let verified = false;
  try {
    verified = await argon2.verify(updatedUser.passphraseHash, passphrase);
  } catch {
    verified = false;
  }
  if (!verified) {
    throw new ResetPassphraseError('Reset passphrase tidak dapat diverifikasi. Coba lagi.');
  }
}

export function openResetDatabase(dbPath: string) {
  if (!existsSync(dbPath)) {
    throw new ResetPassphraseError('Database tidak ditemukan. Periksa volume target.');
  }
  const sqlite = new Database(dbPath);
  sqlite.pragma('foreign_keys = ON');
  return {
    db: drizzle(sqlite, { schema }),
    close: () => sqlite.close()
  };
}

function promptHidden(prompt: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const input = process.stdin;
    let bytes: number[] = [];
    let settled = false;

    const cleanup = () => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
    };
    const settle = (error: Error | null, value = '') => {
      if (settled) return;
      settled = true;
      cleanup();
      bytes.fill(0);
      bytes = [];
      if (error) rejectPromise(error);
      else resolvePromise(value);
    };
    const onData = (chunk: Buffer) => {
      for (const byte of chunk) {
        if (byte === 3 || byte === 4 || byte === 27) {
          process.stderr.write('\n');
          settle(new ResetPassphraseError('Reset dibatalkan.'));
          return;
        }
        if (byte === 10 || byte === 13) {
          const value = Buffer.from(bytes).toString('utf8');
          process.stderr.write('\n');
          settle(null, value);
          return;
        }
        if (byte === 8 || byte === 127) {
          while (bytes.length > 0 && (bytes[bytes.length - 1] & 0b1100_0000) === 0b1000_0000) bytes.pop();
          bytes.pop();
          continue;
        }
        bytes.push(byte);
      }
    };

    input.setRawMode(true);
    process.stderr.write(prompt);
    input.on('data', onData);
    input.resume();
  });
}

function promptLine(prompt: string): Promise<string> {
  return new Promise((resolvePromise) => {
    const reader = createInterface({ input: process.stdin, output: process.stderr, terminal: true });
    reader.question(prompt, (answer) => {
      reader.close();
      resolvePromise(answer);
    });
  });
}

function hasPassphraseEnvironment(env: NodeJS.ProcessEnv): boolean {
  const forbiddenKeys = new Set(['PASSPHRASE', 'KASRT_PASSPHRASE', 'KASRT_RESET_PASSPHRASE', 'RESET_PASSPHRASE']);
  return Object.keys(env).some((key) => forbiddenKeys.has(key.toUpperCase()));
}

export function parseResetArgs(args: readonly string[]): { username: string; recoverBendahara: boolean } {
  let username = defaultRecoveryUsername;
  let recoverBendahara = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--username') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) {
        throw new ResetPassphraseError('--username wajib diisi.', 2);
      }
      username = canonicalUsername(value);
      index += 1;
      continue;
    }
    if (arg.startsWith('--username=')) {
      username = canonicalUsername(arg.slice('--username='.length));
      continue;
    }
    if (arg === '--recover-bendahara') {
      recoverBendahara = true;
      continue;
    }
    throw new ResetPassphraseError(`Argumen tidak dikenal: ${arg}.`, 2);
  }
  if (!username) {
    throw new ResetPassphraseError('--username wajib diisi.', 2);
  }
  return { username, recoverBendahara };
}

async function main(): Promise<void> {
  try {
    const args = parseResetArgs(process.argv.slice(2));
    if (!process.stdin.isTTY) {
      throw new ResetPassphraseError('Reset passphrase harus dijalankan interaktif di TTY.', 2);
    }
    if (hasPassphraseEnvironment(process.env)) {
      throw new ResetPassphraseError('Passphrase tidak boleh diberikan lewat variabel lingkungan.', 2);
    }
    if (args.recoverBendahara) {
      const confirmation = await promptLine(`Ketik PULIHKAN untuk memulihkan ${args.username} sebagai Bendahara aktif: `);
      if (confirmation.trim() !== 'PULIHKAN') {
        throw new ResetPassphraseError('Reset dibatalkan: konfirmasi pemulihan tidak cocok.');
      }
    }

    const passphrase = await promptHidden('Passphrase baru: ');
    const repeatedPassphrase = await promptHidden('Ulangi passphrase baru: ');
    const dbPath = process.env.DB_PATH ?? '/data/kas-rt.db';
    const database = openResetDatabase(dbPath);
    try {
      await performPassphraseReset(database.db, passphrase, repeatedPassphrase, args);
    } finally {
      database.close();
    }
    console.log(`Reset passphrase ${args.username} selesai. Sesi user tersebut sudah dihapus; silakan masuk dengan passphrase baru.`);
  } catch (error) {
    if (error instanceof ResetPassphraseError) {
      console.error(error.message);
      process.exitCode = error.exitCode;
    } else {
      console.error('Reset passphrase gagal. Periksa database dan coba lagi.');
      process.exitCode = 1;
    }
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  void main();
}
