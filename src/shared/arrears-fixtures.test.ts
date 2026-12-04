import { describe, expect, it } from 'vitest';
import { arrearsFor } from './domain.js';
import { arrearsFixture, fixtureHouseholdByLabel } from './arrears-fixtures.js';

describe('fixture tunggakan fiktif', () => {
  it('memuat kombinasi rumah dihuni, kosong, disita, dan kembali dihuni', () => {
    const statuses = new Set(arrearsFixture.households.flatMap((household) => household.statusChanges.map((change) => change.status)));
    expect(statuses.has('disita')).toBe(true);
    expect(arrearsFixture.households.some((household) => household.statusChanges.length === 0)).toBe(true);
    expect(arrearsFixture.households.some((household) => household.statusChanges.at(-1)?.status === 'dihuni' && household.statusChanges.length > 1)).toBe(true);
  });

  it('menghasilkan urutan nominal terbesar yang dapat dipakai tes e2e', () => {
    const rows = arrearsFixture.households.map((household) => {
      const result = arrearsFor({
        household: {
          billingStartMonth: household.billingStartMonth,
          openingArrearsMonths: household.openingArrearsMonths
        },
        statusChanges: household.statusChanges,
        asOfDate: arrearsFixture.asOfDate,
        existingAllocations: household.paidAllocations,
        settings: arrearsFixture.settings
      });
      return { label: household.label, total: result.totalActiveAmountSen, months: result.activeArrearsMonths };
    }).filter((row) => row.months > 0)
      .sort((left, right) => right.total - left.total);

    expect(rows.map((row) => row.label)).toEqual(arrearsFixture.expectedActiveArrearsOrder);
    expect(fixtureHouseholdByLabel('6A').headName).toContain('Fiktif');
  });
});
