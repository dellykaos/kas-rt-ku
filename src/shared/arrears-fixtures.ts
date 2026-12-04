import type { HouseholdStatusChange, PaymentAllocationInput } from './domain.js';

export type ArrearsFixtureHousehold = {
  houseNumber: number;
  houseLetter: string;
  label: string;
  headName: string;
  waPhone: null;
  billingStartMonth: string;
  openingArrearsMonths: number;
  statusChanges: HouseholdStatusChange[];
  paidAllocations: PaymentAllocationInput[];
};

const monthlyFeeSen = 20_000_000;

function paidMonths(months: readonly string[]): PaymentAllocationInput[] {
  return months.map((month) => ({
    billMonth: month,
    amountSen: monthlyFeeSen,
    isOpeningArrears: false
  }));
}

export const arrearsFixture = {
  asOfDate: '2027-06-10',
  settings: {
    billingOpenDay: 25,
    dueDay: 5,
    bookCutoffDay: 24,
    monthlyFeeSen
  },
  expectedActiveArrearsOrder: ['17B', '6A', '10', '43'],
  households: [
    {
      houseNumber: 17,
      houseLetter: 'B',
      label: '17B',
      headName: 'Kepala Fiktif 17B',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 2,
      statusChanges: [],
      paidAllocations: paidMonths(['2026-09'])
    },
    {
      houseNumber: 6,
      houseLetter: 'A',
      label: '6A',
      headName: 'Kepala Fiktif 6A',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 0,
      statusChanges: [],
      paidAllocations: paidMonths(['2026-09'])
    },
    {
      houseNumber: 10,
      houseLetter: '',
      label: '10',
      headName: 'Pemilik Fiktif 10',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 0,
      statusChanges: [{ status: 'kosong', effectiveMonth: '2026-09' }],
      paidAllocations: paidMonths(['2026-09', '2026-10', '2026-11'])
    },
    {
      houseNumber: 43,
      houseLetter: '',
      label: '43',
      headName: 'Kepala Fiktif 43',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 0,
      statusChanges: [
        { status: 'disita', effectiveMonth: '2027-01' },
        { status: 'dihuni', effectiveMonth: '2027-06' }
      ],
      paidAllocations: paidMonths(['2026-09'])
    },
    {
      houseNumber: 1,
      houseLetter: '',
      label: '1',
      headName: 'Pemilik Fiktif 1',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 1,
      statusChanges: [{ status: 'disita', effectiveMonth: '2026-12' }],
      paidAllocations: paidMonths(['2026-09'])
    },
    {
      houseNumber: 6,
      houseLetter: 'B',
      label: '6B',
      headName: 'Kepala Fiktif 6B',
      waPhone: null,
      billingStartMonth: '2026-09',
      openingArrearsMonths: 0,
      statusChanges: [],
      paidAllocations: paidMonths([
        '2026-09', '2026-10', '2026-11', '2026-12',
        '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06'
      ])
    }
  ] satisfies ArrearsFixtureHousehold[]
} as const;

export function fixtureHouseholdByLabel(label: string): ArrearsFixtureHousehold {
  const household = arrearsFixture.households.find((row) => row.label === label);
  if (!household) {
    throw new Error(`Fixture kavling ${label} tidak ditemukan.`);
  }
  return household;
}
