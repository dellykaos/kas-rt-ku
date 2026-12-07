export type DemoCashExpense = {
  monthOffset: number;
  day: number;
  categoryName: string;
  description: string;
  amountSen: number;
  accountId: 'bca' | 'cash';
};

const baseExpenses: Array<Omit<DemoCashExpense, 'monthOffset' | 'day'>> = [
  { categoryName: 'Gaji security', description: 'Gaji security bulanan (Demo)', amountSen: 120_000_000, accountId: 'bca' },
  { categoryName: 'Token listrik', description: 'Token listrik pos keamanan (Demo)', amountSen: 35_000_000, accountId: 'bca' },
  { categoryName: 'Kebersihan lingkungan', description: 'Upah kebersihan lingkungan (Demo)', amountSen: 45_000_000, accountId: 'cash' },
  { categoryName: 'Lain-lain', description: 'Lampu penerangan jalan (Demo)', amountSen: 18_500_000, accountId: 'cash' },
  { categoryName: 'Kebersihan lingkungan', description: 'Kantong sampah dan sapu (Demo)', amountSen: 12_750_000, accountId: 'cash' },
  { categoryName: 'Token listrik', description: 'Token listrik taman (Demo)', amountSen: 15_000_000, accountId: 'bca' },
  { categoryName: 'Lain-lain', description: 'Perbaikan pintu pos (Demo)', amountSen: 27_500_000, accountId: 'cash' },
  { categoryName: 'Kebersihan lingkungan', description: 'Pembersihan saluran air (Demo)', amountSen: 32_000_000, accountId: 'cash' },
  { categoryName: 'Lain-lain', description: 'Cat dan kuas fasilitas umum (Demo)', amountSen: 21_250_000, accountId: 'cash' },
  { categoryName: 'Gaji security', description: 'Tunjangan keamanan kegiatan (Demo)', amountSen: 20_000_000, accountId: 'cash' }
];

export const demoCashExpenses: DemoCashExpense[] = Array.from({ length: 40 }, (_, index) => {
  const base = baseExpenses[index % baseExpenses.length];
  const monthOffset = Math.floor(index / baseExpenses.length);
  return {
    ...base,
    monthOffset,
    day: 2 + (index % baseExpenses.length) * 2,
    amountSen: base.amountSen + monthOffset * 500_000,
    description: base.description.replace('(Demo)', `(Demo ${monthOffset + 1})`)
  };
});

export const demoOtherIncome = {
  monthOffset: 1,
  day: 12,
  description: 'Donasi kegiatan warga (Demo)',
  amountSen: 75_000_000,
  accountId: 'cash' as const
};

export const demoTransfer = {
  monthOffset: 2,
  day: 15,
  description: 'Pindah dana operasional ke cash (Demo)',
  amountSen: 50_000_000,
  fromAccountId: 'bca' as const,
  toAccountId: 'cash' as const
};
