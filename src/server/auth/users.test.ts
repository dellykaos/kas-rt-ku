import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../db/index.js';
import { users } from '../db/schema.js';
import { patchUserAccount } from './users.js';

function insertUser(db: ReturnType<typeof createDatabase>['db'], username: string, role: 'bendahara' | 'rt' | 'viewer') {
  return db.insert(users).values({
    username,
    passphraseHash: 'hash-fixture',
    displayName: username,
    role,
    isActive: true,
    authVersion: 1,
    createdAt: new Date().toISOString()
  }).returning().get();
}

describe('patchUserAccount', () => {
  it('mengembalikan unauthorized saat aktor yang dibaca ulang bukan Bendahara aktif', () => {
    const database = createDatabase(':memory:');
    const actor = insertUser(database.db, 'aktor', 'bendahara');
    const target = insertUser(database.db, 'target', 'viewer');
    database.db.update(users).set({ role: 'viewer' }).where(eq(users.id, actor.id)).run();

    const outcome = patchUserAccount(database.db, actor.id, target.id, { role: 'rt' });
    expect(outcome).toEqual({ status: 'unauthorized' });
    database.close();
  });
});
