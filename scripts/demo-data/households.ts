import { uniqueCode as productionUniqueCode } from '../../src/shared/domain.js';

export type DemoPaymentPattern = 'lunas' | 'telat1' | 'telat2' | 'cicilan' | 'muka2' | 'muka3' | 'cash' | 'tidak-bayar';

export type DemoHousehold = {
  houseNumber: number;
  houseLetter: string;
  label: string;
  uniqueCode: number;
  headName: string;
  waPhone: string | null;
  openingArrearsMonths: number;
  paymentPattern: DemoPaymentPattern;
  status: 'dihuni' | 'kosong' | 'disita';
};

type DemoHouseholdSpec = Omit<DemoHousehold, 'label' | 'uniqueCode' | 'waPhone'> & {
  waPhone?: string | null;
};

function spec(
  houseNumber: number,
  houseLetter: string,
  headName: string,
  paymentPattern: DemoPaymentPattern,
  options: Partial<Pick<DemoHouseholdSpec, 'openingArrearsMonths' | 'status' | 'waPhone'>> = {}
): DemoHouseholdSpec {
  return {
    houseNumber,
    houseLetter,
    headName,
    paymentPattern,
    openingArrearsMonths: options.openingArrearsMonths ?? 0,
    status: options.status ?? 'dihuni',
    waPhone: options.waPhone
  };
}

const specs: DemoHouseholdSpec[] = [
  spec(1, 'A', 'Aditya Pramudya (Demo)', 'lunas'),
  spec(2, '', 'Sari Wulandari (Demo)', 'cicilan', { openingArrearsMonths: 2 }),
  spec(3, '', 'Bambang Nugroho (Demo)', 'telat1'),
  spec(4, '', 'Dewi Lestari (Demo)', 'lunas'),
  spec(5, '', 'Hendra Gunawan (Demo)', 'cash'),
  spec(6, 'A', 'Budi Santosa (Demo)', 'cicilan'),
  spec(6, 'B', 'Rina Marlina (Demo)', 'telat2', { openingArrearsMonths: 2 }),
  spec(7, '', 'Agus Firmansyah (Demo)', 'lunas'),
  spec(8, '', 'Lina Kusuma (Demo)', 'lunas', { status: 'kosong' }),
  spec(9, '', 'Tono Prasetyo (Demo)', 'telat1'),
  spec(10, '', 'Siti Aminah (Demo)', 'muka3'),
  spec(10, 'A', 'Yusuf Maulana (Demo)', 'lunas'),
  spec(11, '', 'Ratna Puspita (Demo)', 'telat2'),
  spec(12, '', 'Eko Saputra (Demo)', 'lunas'),
  spec(13, '', 'Maya Anggraini (Demo)', 'cicilan'),
  spec(14, '', 'Dedi Kurniawan (Demo)', 'cash'),
  spec(15, '', 'Nina Fitriani (Demo)', 'lunas'),
  spec(16, '', 'Rudi Hartono (Demo)', 'telat1'),
  spec(17, 'A', 'Fajar Ramadhan (Demo)', 'telat2', { openingArrearsMonths: 3 }),
  spec(17, 'B', 'Wulan Maharani (Demo)', 'muka2'),
  spec(18, '', 'Andi Wijaya (Demo)', 'lunas'),
  spec(19, '', 'Sri Wahyuni (Demo)', 'cicilan'),
  spec(20, '', 'Joko Susilo (Demo)', 'telat1'),
  spec(21, '', 'Putri Ayudia (Demo)', 'telat2', { status: 'kosong' }),
  spec(22, '', 'Rizky Ramadhan (Demo)', 'lunas'),
  spec(23, '', 'Anisa Rahma (Demo)', 'cash'),
  spec(24, '', 'Fauzi Abdullah (Demo)', 'cicilan'),
  spec(25, '', 'Laras Puspitasari (Demo)', 'telat2', { openingArrearsMonths: 2 }),
  spec(26, '', 'Gilang Prakoso (Demo)', 'lunas'),
  spec(27, '', 'Mega Kartika (Demo)', 'telat1'),
  spec(28, '', 'Irfan Hakim (Demo)', 'cicilan'),
  spec(29, '', 'Citra Dewangga (Demo)', 'lunas'),
  spec(30, '', 'Bagus Wirawan (Demo)', 'telat2'),
  spec(31, '', 'Ayu Paramitha (Demo)', 'cash'),
  spec(32, '', 'Yoga Pratama (Demo)', 'lunas'),
  spec(33, '', 'Intan Permata (Demo)', 'telat1'),
  spec(34, '', 'Rangga Saputra (Demo)', 'cicilan'),
  spec(35, '', 'Sinta Maharani (Demo)', 'tidak-bayar', { status: 'disita' }),
  spec(36, '', 'Fikri Maulana (Demo)', 'lunas'),
  spec(37, '', 'Nadia Safitri (Demo)', 'telat2', { openingArrearsMonths: 1 }),
  spec(38, '', 'Arif Budiman (Demo)', 'lunas'),
  spec(39, '', 'Tiara Anjani (Demo)', 'cicilan'),
  spec(40, '', 'Haris Maulana (Demo)', 'telat1'),
  spec(41, '', 'Vina Oktaviani (Demo)', 'lunas'),
  spec(42, '', 'Dimas Prasetyo (Demo)', 'cash'),
  spec(43, '', 'Aulia Rahmadani (Demo)', 'telat2', { openingArrearsMonths: 2 })
];

export const demoHouseholds: DemoHousehold[] = specs.map((row, index) => {
  const label = `${row.houseNumber}${row.houseLetter}`;
  return {
    ...row,
    label,
    uniqueCode: productionUniqueCode(row.houseNumber, row.houseLetter),
    waPhone: row.waPhone === null || (index + 1) % 8 === 0
      ? null
      : `62812000000${String(index + 1).padStart(2, '0')}`
  };
});
