import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import Database from 'better-sqlite3';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import type { AppDatabase } from '../db/index.js';
import * as schema from '../db/schema.js';
import { sessions, settings, users } from '../db/schema.js';
import { validatePassphrase } from '../auth/passphrase-policy.js';

type UserRow = typeof users.$inferSelect;
type Queryable = Pick<AppDatabase, 'select'>;

type ResetGuard =
  | { status: 'ok'; user: UserRow }
  | { status: 'demo' }
  | { status: 'no-users' }
  | { status: 'multiple-users' };

export class ResetPassphraseError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = 'ResetPassphraseError';
    this.exitCode = exitCode;
  }
}

function readResetGuard(db: Queryable): ResetGuard {
  const demoMode = db.select({ value: settings.value }).from(settings).where(eq(settings.key, 'demo_mode')).get();
  if (demoMode?.value === '1') {
    return { status: 'demo' };
  }
  const allUsers = db.select().from(users).all();
  if (allUsers.length === 0) {
    return { status: 'no-users' };
  }
  if (allUsers.length !== 1) {
    return { status: 'multiple-users' };
  }
  return { status: 'ok', user: allUsers[0] };
}

function guardError(status: Exclude<ResetGuard['status'], 'ok'>): ResetPassphraseError {
  if (status === 'demo') {
    return new ResetPassphraseError('Reset passphrase tidak tersedia untuk database mode demo. Untuk memulai ulang database demo, jalankan pnpm seed:demo -- --force.');
  }
  if (status === 'no-users') {
    return new ResetPassphraseError('Database belum memiliki user. Buat passphrase lewat layar setup aplikasi.');
  }
  return new ResetPassphraseError('Reset passphrase hanya mendukung database dengan tepat satu user.');
}

function throwUnlessGuardOk(guard: ResetGuard): asserts guard is { status: 'ok'; user: UserRow } {
  if (guard.status !== 'ok') {
    throw guardError(guard.status);
  }
}

export async function performPassphraseReset(db: AppDatabase, passphrase: string, repeatedPassphrase: string): Promise<void> {
  if (passphrase !== repeatedPassphrase) {
    throw new ResetPassphraseError('Passphrase tidak sama.');
  }
  const validationError = validatePassphrase(passphrase);
  if (validationError) {
    throw new ResetPassphraseError(validationError);
  }
  const initialGuard = readResetGuard(db);
  throwUnlessGuardOk(initialGuard);

  let passphraseHash: string;
  try {
    passphraseHash = await argon2.hash(passphrase, { type: argon2.argon2id });
  } catch {
    throw new ResetPassphraseError('Passphrase tidak dapat diproses. Coba lagi.');
  }

  const outcome = db.transaction((tx) => {
    const guard = readResetGuard(tx);
    if (guard.status !== 'ok') {
      return guard.status;
    }
    const updated = tx.update(users)
      .set({ passphraseHash })
      .where(and(eq(users.id, guard.user.id), eq(users.passphraseHash, guard.user.passphraseHash)))
      .run();
    if (updated.changes !== 1) {
      return 'conflict' as const;
    }
    tx.delete(sessions).run();
    return 'ok' as const;
  }, { behavior: 'immediate' });

  if (outcome === 'conflict') {
    throw new ResetPassphraseError('Passphrase berubah saat reset berjalan. Ulangi perintah.');
  }
  if (outcome !== 'ok') {
    throw guardError(outcome);
  }

  const updatedUser = db.select().from(users).where(eq(users.id, initialGuard.user.id)).get();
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
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      bytes.fill(0);
      bytes = [];
      if (error) {
        rejectPromise(error);
      } else {
        resolvePromise(value);
      }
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
          while (bytes.length > 0 && (bytes[bytes.length - 1] & 0b1100_0000) === 0b1000_0000) {
            bytes.pop();
          }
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

function hasPassphraseEnvironment(env: NodeJS.ProcessEnv): boolean {
  const forbiddenKeys = new Set(['PASSPHRASE', 'KASRT_PASSPHRASE', 'KASRT_RESET_PASSPHRASE', 'RESET_PASSPHRASE']);
  return Object.keys(env).some((key) => forbiddenKeys.has(key.toUpperCase()));
}

async function main(): Promise<void> {
  try {
    if (process.argv.slice(2).length > 0) {
      throw new ResetPassphraseError('Perintah reset tidak menerima argumen.', 2);
    }
    if (!process.stdin.isTTY) {
      throw new ResetPassphraseError('Reset passphrase harus dijalankan interaktif di TTY.', 2);
    }
    if (hasPassphraseEnvironment(process.env)) {
      throw new ResetPassphraseError('Passphrase tidak boleh diberikan lewat variabel lingkungan.', 2);
    }

    const passphrase = await promptHidden('Passphrase baru: ');
    const repeatedPassphrase = await promptHidden('Ulangi passphrase baru: ');
    const dbPath = process.env.DB_PATH ?? '/data/kas-rt.db';
    const database = openResetDatabase(dbPath);
    try {
      await performPassphraseReset(database.db, passphrase, repeatedPassphrase);
    } finally {
      database.close();
    }
    console.log('Reset passphrase selesai. Semua sesi sudah dihapus; silakan masuk dengan passphrase baru.');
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
