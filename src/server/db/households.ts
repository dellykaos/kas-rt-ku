import { eq } from 'drizzle-orm';
import type { AppDatabase } from './index.js';
import { households } from './schema.js';

export function openingArrearsMonthsFor(db: AppDatabase, householdId: number): number {
  const row = db.select({ openingArrearsMonths: households.openingArrearsMonths })
    .from(households)
    .where(eq(households.id, householdId))
    .get();
  if (!row) {
    throw new Error('Kavling tidak ditemukan.');
  }
  return row.openingArrearsMonths;
}
