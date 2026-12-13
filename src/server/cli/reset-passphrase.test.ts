import { describe, expect, it } from 'vitest';
import argon2 from 'argon2';
import { createDatabase } from '../db/index.js';
import { sessions, settings, users } from '../db/schema.js';
import { performPassphraseReset } from './reset-passphrase.js';

const oldPassphrase = 'kata-sandi-lama-1';
const newPassphrase = 'kata-sandi-baru-1';
const otherPassphrase = 'kata-sandi-baru-2';

async function makeDatabase(options: { demo?: boolean; userCount?: number; sessionCount?: number } = {}) {
  const database = createDatabase(':memory:');
  const now = new Date().toISOString();
  const userCount = options.userCount ?? 1;
  const oldHash = await argon2.hash(oldPassphrase, { type: argon2.argon2id });
  let firstUserId: number | null = null;
  for (let index = 0; index < userCount; index += 1) {
    const user = database.db.insert(users).values({
      username: index === 0 ? 'bendahara' : `cadangan-${index}`,
      passphraseHash: index === 0 ? oldHash : await argon2.hash(`cadangan-${index}`, { type: argon2.argon2id }),
      displayName: index === 0 ? 'Bendahara' : `Cadangan ${index}`,
      role: index === 0 ? 'bendahara' : 'viewer',
      isActive: true,
      authVersion: 1,
      createdAt: now
    }).returning().get();
    if (index === 0) {
      firstUserId = user.id;
    }
  }
  const sessionCount = options.sessionCount ?? 2;
  if (firstUserId !== null) {
    for (let index = 0; index < sessionCount; index += 1) {
      database.db.insert(sessions).values({
        tokenHash: `token-fiktif-${index}`,
        userId: firstUserId,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        createdAt: now
      }).run();
    }
  }
  if (options.demo) {
    database.db.insert(settings).values({ key: 'demo_mode', value: '1' }).run();
  }
  return { ...database, oldHash };
}

function sessionCount(db: ReturnType<typeof createDatabase>['db']): number {
  return db.select().from(sessions).all().length;
}

describe('performPassphraseReset', () => {
  it('menulis hash argon2id baru, menghapus semua sesi, dan hash terverifikasi terhadap passphrase baru', async () => {
    const { db, close, oldHash } = await makeDatabase();
    const before = db.select().from(users).get();
    expect(before?.passphraseHash).toBe(oldHash);
    expect(sessionCount(db)).toBe(2);

    await performPassphraseReset(db, newPassphrase, newPassphrase);

    const after = db.select().from(users).get();
    expect(after?.passphraseHash).toBeTruthy();
    expect(after?.passphraseHash).not.toBe(oldHash);
    expect(after?.passphraseHash).toContain('$argon2id$');
    expect(await argon2.verify(after!.passphraseHash, newPassphrase)).toBe(true);
    expect(await argon2.verify(after!.passphraseHash, oldPassphrase)).toBe(false);
    expect(sessionCount(db)).toBe(0);
    close();
  }, 20000);

  it('menolak dua input berbeda tanpa mengubah hash atau sesi', async () => {
    const { db, close, oldHash } = await makeDatabase();

    await expect(performPassphraseReset(db, newPassphrase, otherPassphrase)).rejects.toThrow('Passphrase tidak sama.');

    expect(db.select().from(users).get()?.passphraseHash).toBe(oldHash);
    expect(sessionCount(db)).toBe(2);
    close();
  });

  it('memakai aturan validatePassphrase: 7 karakter ditolak tanpa perubahan dan pesan sama dengan server', async () => {
    const { db, close, oldHash } = await makeDatabase();

    await expect(performPassphraseReset(db, 'abcdefg', 'abcdefg')).rejects.toThrow('Passphrase minimal 8 karakter.');

    expect(db.select().from(users).get()?.passphraseHash).toBe(oldHash);
    expect(sessionCount(db)).toBe(2);
    close();
  });

  it('menerima tepat 8 karakter', async () => {
    const { db, close } = await makeDatabase();

    await performPassphraseReset(db, 'abcdefgh', 'abcdefgh');

    const after = db.select().from(users).get();
    expect(await argon2.verify(after!.passphraseHash, 'abcdefgh')).toBe(true);
    close();
  }, 20000);

  it('membatalkan perubahan hash bila penghapusan sesi di transaksi yang sama gagal', async () => {
    const { db, sqlite, close, oldHash } = await makeDatabase();
    sqlite.exec("CREATE TRIGGER fail_delete_sessions BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'delete sessions gagal'); END");

    await expect(performPassphraseReset(db, newPassphrase, newPassphrase)).rejects.toThrow();

    expect(db.select().from(users).get()?.passphraseHash).toBe(oldHash);
    expect(sessionCount(db)).toBe(2);
    sqlite.exec('DROP TRIGGER fail_delete_sessions');
    close();
  }, 20000);

  it('menolak database mode demo tanpa mengubah hash atau sesi', async () => {
    const { db, close, oldHash } = await makeDatabase({ demo: true });

    await expect(performPassphraseReset(db, newPassphrase, newPassphrase)).rejects.toThrow('Reset passphrase tidak tersedia untuk database mode demo. Untuk memulai ulang database demo, jalankan pnpm seed:demo -- --force.');

    expect(db.select().from(users).get()?.passphraseHash).toBe(oldHash);
    expect(sessionCount(db)).toBe(2);
    close();
  });

  it('menolak database tanpa user dengan arahan ke layar setup', async () => {
    const { db, close } = await makeDatabase({ userCount: 0, sessionCount: 0 });

    await expect(performPassphraseReset(db, newPassphrase, newPassphrase)).rejects.toThrow('layar setup');

    expect(db.select().from(users).all()).toHaveLength(0);
    close();
  });

  it('menolak database dengan dua user tanpa mengubah hash atau sesi', async () => {
    const { db, close, oldHash } = await makeDatabase({ userCount: 2 });
    const hashesBefore = db.select().from(users).all().map((row) => row.passphraseHash);

    await expect(performPassphraseReset(db, newPassphrase, newPassphrase)).rejects.toThrow('tepat satu user');

    expect(db.select().from(users).all().map((row) => row.passphraseHash)).toEqual(hashesBefore);
    expect(db.select().from(users).all()[0]?.passphraseHash).toBe(oldHash);
    expect(sessionCount(db)).toBe(2);
    close();
  });

  it('pesan error tidak memuat passphrase baru', async () => {
    const { db, close } = await makeDatabase({ demo: true });

    const failure = await performPassphraseReset(db, newPassphrase, newPassphrase).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain(newPassphrase);
    close();
  });
});
