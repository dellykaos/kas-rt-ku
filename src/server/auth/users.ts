import { and, eq, ne, sql } from 'drizzle-orm';
import argon2 from 'argon2';
import type { AppDatabase } from '../db/index.js';
import { sessions, users } from '../db/schema.js';
import type { UserRole } from './access-policy.js';
import { validatePassphrase } from './passphrase-policy.js';

export type UserRow = typeof users.$inferSelect;
export type SafeUser = {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
};

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function canonicalUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function validateUsername(username: string): string | null {
  return /^[a-z0-9._-]{3,32}$/.test(username) ? null : 'Username harus 3-32 karakter huruf kecil, angka, titik, garis bawah, atau strip.';
}

export function validateDisplayName(displayName: string): string | null {
  const length = displayName.trim().length;
  return length >= 1 && length <= 80 ? null : 'Nama tampilan wajib 1-80 karakter.';
}

export function serializeUser(row: UserRow): SafeUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    role: row.role,
    isActive: row.isActive
  };
}

export function findUserByUsername(db: AppDatabase, username: string): UserRow | null {
  const canonical = canonicalUsername(username);
  return db.select().from(users).where(sql`lower(${users.username}) = ${canonical}`).get() ?? null;
}

export function activeBendaharaCount(db: Pick<AppDatabase, 'select'>, excludingUserId?: number): number {
  const conditions = [eq(users.role, 'bendahara'), eq(users.isActive, true)];
  if (excludingUserId !== undefined) {
    conditions.push(ne(users.id, excludingUserId));
  }
  return db.select({ id: users.id }).from(users).where(and(...conditions)).all().length;
}

export function actorIsActiveBendahara(db: Pick<AppDatabase, 'select'>, actorId: number): boolean {
  const actor = db.select().from(users).where(eq(users.id, actorId)).get();
  return actor?.role === 'bendahara' && actor.isActive === true;
}

export type UserWriteOutcome =
  | { status: 'ok'; user?: SafeUser }
  | { status: 'unauthorized' }
  | { status: 'not-found' }
  | { status: 'duplicate' }
  | { status: 'last-bendahara' }
  | { status: 'validation'; error: string };

export async function createUserAccount(
  db: AppDatabase,
  actorId: number,
  input: { username: string; displayName: string; role: UserRole; passphrase: string }
): Promise<UserWriteOutcome> {
  const username = normalizeUsername(input.username);
  const displayName = input.displayName.trim();
  const usernameError = validateUsername(username);
  if (usernameError) return { status: 'validation', error: usernameError };
  const displayNameError = validateDisplayName(displayName);
  if (displayNameError) return { status: 'validation', error: displayNameError };
  const passphraseError = validatePassphrase(input.passphrase);
  if (passphraseError) return { status: 'validation', error: passphraseError };

  const passphraseHash = await argon2.hash(input.passphrase, { type: argon2.argon2id });
  return db.transaction((tx) => {
    if (!actorIsActiveBendahara(tx, actorId)) return { status: 'unauthorized' as const };
    if (findUserByUsername(tx, username)) return { status: 'duplicate' as const };
    const row = tx.insert(users).values({
      username,
      displayName,
      role: input.role,
      isActive: true,
      authVersion: 1,
      passphraseHash,
      createdAt: new Date().toISOString()
    }).returning().get();
    return { status: 'ok' as const, user: serializeUser(row) };
  }, { behavior: 'immediate' });
}

export function patchUserAccount(
  db: AppDatabase,
  actorId: number,
  targetId: number,
  patch: { role?: UserRole; isActive?: boolean }
): UserWriteOutcome {
  return db.transaction((tx) => {
    if (!actorIsActiveBendahara(tx, actorId)) return { status: 'last-bendahara' as const };
    const target = tx.select().from(users).where(eq(users.id, targetId)).get();
    if (!target) return { status: 'not-found' as const };
    const nextRole = patch.role ?? target.role;
    const nextActive = patch.isActive ?? target.isActive;
    const wasActiveBendahara = target.role === 'bendahara' && target.isActive;
    const staysActiveBendahara = nextRole === 'bendahara' && nextActive;
    if (wasActiveBendahara && !staysActiveBendahara && activeBendaharaCount(tx, target.id) === 0) {
      return { status: 'last-bendahara' as const };
    }
    tx.update(users).set({
      role: nextRole,
      isActive: nextActive,
      authVersion: target.authVersion + 1
    }).where(eq(users.id, target.id)).run();
    tx.delete(sessions).where(eq(sessions.userId, target.id)).run();
    const updated = tx.select().from(users).where(eq(users.id, target.id)).get();
    return updated ? { status: 'ok' as const, user: serializeUser(updated) } : { status: 'not-found' as const };
  }, { behavior: 'immediate' });
}

export async function resetUserPassphrase(
  db: AppDatabase,
  actorId: number,
  targetId: number,
  newPassphrase: string
): Promise<UserWriteOutcome> {
  const passphraseError = validatePassphrase(newPassphrase);
  if (passphraseError) return { status: 'validation', error: passphraseError };
  const passphraseHash = await argon2.hash(newPassphrase, { type: argon2.argon2id });
  return db.transaction((tx) => {
    if (!actorIsActiveBendahara(tx, actorId)) return { status: 'unauthorized' as const };
    const target = tx.select().from(users).where(eq(users.id, targetId)).get();
    if (!target) return { status: 'not-found' as const };
    tx.update(users).set({
      passphraseHash,
      authVersion: target.authVersion + 1
    }).where(eq(users.id, target.id)).run();
    tx.delete(sessions).where(eq(sessions.userId, target.id)).run();
    return { status: 'ok' as const };
  }, { behavior: 'immediate' });
}
