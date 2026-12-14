import {
  arrearsFor,
  isValidDate,
  isValidMonth,
  statusAt,
  type BillingSettings,
  type HouseholdStatusChange,
  type PaymentAllocationInput
} from './domain.js';
import { calculateCashLedger } from './cash-ledger.js';

export type MonthlyReportSettings = BillingSettings & {
  dueDay: number;
  monthlyFeeSen: number;
  treasurerName: string;
  deputyName: string;
  chairmanName: string;
  reportKopLines: readonly string[];
  reportTitleName: string;
};

export type MonthlyReportOpeningInput = {
  status: 'unconfigured' | 'confirmed';
  month: string | null;
};

export type MonthlyReportAccountInput = {
  id: string;
  name?: string;
  openingBalanceSen: number;
};

export type MonthlyReportPaymentInput = {
  id: number;
  householdId: number;
  accountId: string;
  paidOn: string;
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesPaymentId: number | null;
  allocations: readonly PaymentAllocationInput[];
};

export type MonthlyReportCashTransactionInput = {
  id: number;
  txDate: string;
  kind: 'expense' | 'other_income' | 'transfer';
  accountId: string;
  transferToAccountId: string | null;
  categoryId: number | null;
  description: string;
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesTxId: number | null;
};

export type MonthlyReportExpenseCategoryInput = {
  id: number;
  name: string;
};

export type MonthlyReportHouseholdInput = {
  id: number;
  label: string;
  billingStartMonth: string;
  openingArrearsMonths: number;
  statusChanges: readonly HouseholdStatusChange[];
};

export type MonthlyReportInput = {
  month: string;
  opening: MonthlyReportOpeningInput;
  settings: MonthlyReportSettings;
  accounts: readonly MonthlyReportAccountInput[];
  payments: readonly MonthlyReportPaymentInput[];
  cashTransactions: readonly MonthlyReportCashTransactionInput[];
  expenseCategories: readonly MonthlyReportExpenseCategoryInput[];
  households: readonly MonthlyReportHouseholdInput[];
  reportAssets: {
    logoLeft: boolean;
    logoRight: boolean;
  };
  signature: {
    place: string;
    date: string;
  };
};

export type MonthlyReportUnconfigured = {
  status: 'unconfigured';
  month: string;
};

export type MonthlyReportBeforeOpening = {
  status: 'before_opening';
  month: string;
  openingMonth: string;
  message: string;
};

export type MonthlyReportAccountAmount = {
  accountId: string;
  label: string;
  amountSen: number;
};

export type MonthlyReportPaymentCorrection = {
  paymentId: number;
  paidOn: string;
  label: 'Koreksi pembayaran';
  amountSen: number;
};

export type MonthlyReportIncomeLine = {
  id: number;
  txDate: string;
  label: 'Pemasukan lain' | 'Koreksi pemasukan';
  description: string;
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesTxId: number | null;
};

export type MonthlyReportExpenseLine = {
  id: number;
  txDate: string;
  label: 'Pengeluaran' | 'Koreksi pengeluaran';
  categoryId: number | null;
  categoryName: string;
  accountId: string;
  accountLabel: string;
  description: string;
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesTxId: number | null;
};

export type MonthlyReportExpenseCategorySection = {
  categoryId: number | null;
  categoryName: string;
  totalSen: number;
  items: MonthlyReportExpenseLine[];
};

export type MonthlyReportAccountSection = {
  accountId: string;
  label: string;
  receipts: {
    duesSen: number;
    additionalDuesSen: number;
    uniqueCodeSen: number;
    paymentCorrections: MonthlyReportPaymentCorrection[];
    otherIncome: MonthlyReportIncomeLine[];
    totalSen: number;
  };
  expenses: {
    byCategory: MonthlyReportExpenseCategorySection[];
    totalSen: number;
  };
};

export type MonthlyReportTransferLine = {
  id: number;
  txDate: string;
  fromAccountId: string;
  fromLabel: string;
  toAccountId: string;
  toLabel: string;
  description: string;
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesTxId: number | null;
};

export type MonthlyReportHouseholdStatus = {
  householdId: number;
  label: string;
  status: 'Sudah' | 'Belum' | 'Kosong' | 'Sita bank';
  activeArrearsMonths: number;
  frozenArrearsMonths: number;
  remainingArrearsMonths: number;
  totalActiveArrearsAmountSen: number;
};

export type MonthlyReportBranding = {
  kopLines: string[];
  titleName: string;
  hasLogoLeft: boolean;
  hasLogoRight: boolean;
};

export type MonthlyReportCrossCheck = {
  openingTotalSen: number;
  signedIncomeSen: number;
  signedExpenseSen: number;
  expectedClosingTotalSen: number;
  accountClosingTotalSen: number;
  balanced: boolean;
};

export type MonthlyReportReady = {
  status: 'ready';
  branding: MonthlyReportBranding;
  month: string;
  monthlyFeeSen: number;
  title: 'Laporan Kas Bulanan';
  period: {
    startDate: string;
    endDate: string;
  };
  openingBalances: {
    accounts: MonthlyReportAccountAmount[];
    totalSen: number;
  };
  bca: MonthlyReportAccountSection;
  cash: MonthlyReportAccountSection;
  transfers: MonthlyReportTransferLine[];
  transfersTotalSen: number;
  closingBalances: {
    accounts: MonthlyReportAccountAmount[];
    totalSen: number;
  };
  signature: {
    place: string;
    date: string;
    treasurerName: string;
    deputyName: string;
    chairmanName: string;
  };
  expenseDetails: MonthlyReportExpenseLine[];
  expenseDetailsTotalSen: number;
  householdStatuses: MonthlyReportHouseholdStatus[];
  crossCheck: MonthlyReportCrossCheck;
};

export type MonthlyReportResult = MonthlyReportUnconfigured | MonthlyReportBeforeOpening | MonthlyReportReady;

export function buildMonthlyReport(input: MonthlyReportInput): MonthlyReportResult {
  if (!isValidMonth(input.month)) {
    throw new Error('Bulan laporan harus memakai format YYYY-MM.');
  }
  if (!isValidDate(input.signature.date)) {
    throw new Error('Tanggal tanda tangan harus memakai format YYYY-MM-DD yang valid.');
  }
  validateSettings(input.settings);

  if (input.opening.status !== 'confirmed' || !input.opening.month) {
    return { status: 'unconfigured', month: input.month };
  }
  if (!isValidMonth(input.opening.month)) {
    throw new Error('Bulan awal pembukuan kas tidak valid.');
  }
  if (input.month < input.opening.month) {
    return {
      status: 'before_opening',
      month: input.month,
      openingMonth: input.opening.month,
      message: `Pembukuan kas dimulai ${input.opening.month}`
    };
  }

  validateInputs(input);

  const ledger = calculateCashLedger({
    openingMonth: input.opening.month,
    period: input.month,
    settings: input.settings,
    accounts: input.accounts.map((account) => ({ id: account.id, openingBalanceSen: account.openingBalanceSen })),
    payments: input.payments.map((payment) => ({
      accountId: payment.accountId,
      paidOn: payment.paidOn,
      amountSen: payment.amountSen
    })),
    cashTransactions: input.cashTransactions.map((transaction) => ({
      txDate: transaction.txDate,
      kind: transaction.kind,
      accountId: transaction.accountId,
      transferToAccountId: transaction.transferToAccountId,
      amountSen: transaction.amountSen
    }))
  });
  assertLedgerSafe(ledger);

  const startDate = ledger.startDate;
  const endDate = ledger.endDate;
  const inPeriod = <T extends { paidOn?: string; txDate?: string }>(row: T) => {
    const date = row.paidOn ?? row.txDate ?? '';
    return date >= startDate && date <= endDate;
  };

  const categoryNames = new Map(input.expenseCategories.map((category) => [category.id, category.name]));
  const sections = new Map<string, MonthlyReportAccountSection>();
  const expenseDetails: MonthlyReportExpenseLine[] = [];

  for (const ledgerAccount of ledger.accounts) {
    const accountId = ledgerAccount.accountId;
    const label = publicAccountLabel(accountId);
    const accountPayments = input.payments
      .filter((payment) => payment.accountId === accountId && inPeriod(payment))
      .sort(compareByDateThenId('paidOn'));
    const normalPayments = accountPayments.filter((payment) => payment.entryKind === 'normal');
    const reversalPayments = accountPayments.filter((payment) => payment.entryKind === 'reversal');

    let duesSen = 0;
    let additionalDuesSen = 0;
    let allocatedSen = 0;
    let normalPaymentTotalSen = 0;
    for (const payment of normalPayments) {
      normalPaymentTotalSen = addSen(normalPaymentTotalSen, payment.amountSen);
      for (const allocation of payment.allocations) {
        allocatedSen = addSen(allocatedSen, allocation.amountSen);
        if (allocation.billMonth === input.month) {
          duesSen = addSen(duesSen, allocation.amountSen);
        } else {
          additionalDuesSen = addSen(additionalDuesSen, allocation.amountSen);
        }
      }
    }
    const uniqueCodeSen = addSen(normalPaymentTotalSen, -allocatedSen);

    const paymentCorrections = reversalPayments.map((payment) => ({
      paymentId: payment.id,
      paidOn: payment.paidOn,
      label: 'Koreksi pembayaran' as const,
      amountSen: payment.amountSen
    }));
    const paymentCorrectionTotalSen = paymentCorrections.reduce((total, row) => addSen(total, row.amountSen), 0);

    const otherIncome = input.cashTransactions
      .filter((transaction) => transaction.accountId === accountId && transaction.kind === 'other_income' && inPeriod(transaction))
      .sort(compareByDateThenId('txDate'))
      .map((transaction) => ({
        id: transaction.id,
        txDate: transaction.txDate,
        label: transaction.entryKind === 'reversal' ? 'Koreksi pemasukan' as const : 'Pemasukan lain' as const,
        description: transaction.description,
        amountSen: transaction.amountSen,
        entryKind: transaction.entryKind,
        reversesTxId: transaction.reversesTxId
      }));
    const otherIncomeTotalSen = otherIncome.reduce((total, row) => addSen(total, row.amountSen), 0);

    let receiptsTotalSen = duesSen;
    receiptsTotalSen = addSen(receiptsTotalSen, additionalDuesSen);
    receiptsTotalSen = addSen(receiptsTotalSen, uniqueCodeSen);
    receiptsTotalSen = addSen(receiptsTotalSen, paymentCorrectionTotalSen);
    receiptsTotalSen = addSen(receiptsTotalSen, otherIncomeTotalSen);
    if (receiptsTotalSen !== ledgerAccount.incomeSen) {
      throw new Error('MONTHLY_REPORT_INCOME_SOURCE_MISMATCH');
    }

    const expenseTransactions = input.cashTransactions
      .filter((transaction) => transaction.accountId === accountId && transaction.kind === 'expense' && inPeriod(transaction))
      .sort(compareByDateThenId('txDate'));
    const expenseLines = expenseTransactions.map((transaction) => expenseLine(transaction, categoryNames));
    expenseDetails.push(...expenseLines);

    const grouped = new Map<number | null, MonthlyReportExpenseCategorySection>();
    for (const line of expenseLines) {
      const key = line.categoryId;
      const group = grouped.get(key) ?? {
        categoryId: key,
        categoryName: line.categoryName,
        totalSen: 0,
        items: []
      };
      group.items.push(line);
      group.totalSen = addSen(group.totalSen, line.amountSen);
      grouped.set(key, group);
    }
    const byCategory = [...grouped.values()];
    const expensesTotalSen = expenseLines.reduce((total, row) => addSen(total, row.amountSen), 0);
    if (expensesTotalSen !== ledgerAccount.expenseSen) {
      throw new Error('MONTHLY_REPORT_EXPENSE_SOURCE_MISMATCH');
    }

    sections.set(accountId, {
      accountId,
      label,
      receipts: {
        duesSen,
        additionalDuesSen,
        uniqueCodeSen,
        paymentCorrections,
        otherIncome,
        totalSen: receiptsTotalSen
      },
      expenses: {
        byCategory,
        totalSen: expensesTotalSen
      }
    });
  }

  const transfers = input.cashTransactions
    .filter((transaction) => transaction.kind === 'transfer' && inPeriod(transaction))
    .sort(compareByDateThenId('txDate'))
    .map((transaction) => {
      if (!transaction.transferToAccountId) {
        throw new Error('Transfer kas harus memiliki akun tujuan.');
      }
      return {
        id: transaction.id,
        txDate: transaction.txDate,
        fromAccountId: transaction.accountId,
        fromLabel: publicAccountLabel(transaction.accountId),
        toAccountId: transaction.transferToAccountId,
        toLabel: publicAccountLabel(transaction.transferToAccountId),
        description: transaction.description,
        amountSen: transaction.amountSen,
        entryKind: transaction.entryKind,
        reversesTxId: transaction.reversesTxId
      };
    });

  expenseDetails.sort((left, right) => left.txDate.localeCompare(right.txDate) || left.id - right.id);
  const transfersTotalSen = transfers.reduce((total, transfer) => addSen(total, transfer.amountSen), 0);
  const expenseDetailsTotalSen = expenseDetails.reduce((total, expense) => addSen(total, expense.amountSen), 0);

  const openAccounts = ledger.accounts.map((account) => ({
    accountId: account.accountId,
    label: publicAccountLabel(account.accountId),
    amountSen: account.openingBalanceSen
  }));
  const closingAccounts = ledger.accounts.map((account) => ({
    accountId: account.accountId,
    label: publicAccountLabel(account.accountId),
    amountSen: account.closingBalanceSen
  }));

  const signedIncomeSen = [...sections.values()].reduce((total, section) => addSen(total, section.receipts.totalSen), 0);
  const signedExpenseSen = [...sections.values()].reduce((total, section) => addSen(total, section.expenses.totalSen), 0);
  const expectedClosingTotalSen = addSen(addSen(ledger.totalOpeningBalanceSen, signedIncomeSen), -signedExpenseSen);
  const balanced = expectedClosingTotalSen === ledger.totalClosingBalanceSen;
  if (!balanced) {
    throw new Error('MONTHLY_REPORT_UNBALANCED');
  }

  return {
    status: 'ready',
    branding: {
      kopLines: input.settings.reportKopLines[0]?.trim() ? input.settings.reportKopLines.map((line) => line.trim()).filter(Boolean) : [],
      titleName: input.settings.reportTitleName.trim(),
      hasLogoLeft: input.reportAssets.logoLeft,
      hasLogoRight: input.reportAssets.logoRight
    },
    month: input.month,
    monthlyFeeSen: input.settings.monthlyFeeSen,
    title: 'Laporan Kas Bulanan',
    period: { startDate, endDate },
    openingBalances: {
      accounts: openAccounts,
      totalSen: ledger.totalOpeningBalanceSen
    },
    bca: sections.get('bca') ?? emptyAccountSection('bca'),
    cash: sections.get('cash') ?? emptyAccountSection('cash'),
    transfers,
    transfersTotalSen,
    closingBalances: {
      accounts: closingAccounts,
      totalSen: ledger.totalClosingBalanceSen
    },
    signature: {
      place: input.signature.place,
      date: input.signature.date,
      treasurerName: input.settings.treasurerName,
      deputyName: input.settings.deputyName,
      chairmanName: input.settings.chairmanName
    },
    expenseDetails,
    expenseDetailsTotalSen,
    householdStatuses: householdStatuses(input, endDate),
    crossCheck: {
      openingTotalSen: ledger.totalOpeningBalanceSen,
      signedIncomeSen,
      signedExpenseSen,
      expectedClosingTotalSen,
      accountClosingTotalSen: ledger.totalClosingBalanceSen,
      balanced
    }
  };
}

function householdStatuses(input: MonthlyReportInput, endDate: string): MonthlyReportHouseholdStatus[] {
  return input.households.map((household) => {
    const paymentRows = input.payments.filter((payment) => payment.householdId === household.id && payment.paidOn <= endDate);
    const allocations = paymentRows.flatMap((payment) => payment.allocations);
    const currentMonthAllocationSen = allocations
      .filter((allocation) => allocation.billMonth === input.month)
      .reduce((total, allocation) => addSen(total, allocation.amountSen), 0);
    const houseStatus = statusAt(household.statusChanges, input.month);
    const arrears = arrearsFor({
      household: {
        billingStartMonth: household.billingStartMonth,
        openingArrearsMonths: household.openingArrearsMonths
      },
      statusChanges: household.statusChanges,
      asOfDate: endDate,
      existingAllocations: allocations,
      settings: input.settings
    });
    const frozenArrearsMonths = arrears.arrears.filter((entry) => entry.frozen).length;
    return {
      householdId: household.id,
      label: household.label,
      status: houseStatus === 'disita'
        ? 'Sita bank' as const
        : houseStatus === 'kosong'
          ? 'Kosong' as const
          : currentMonthAllocationSen > 0
            ? 'Sudah' as const
            : 'Belum' as const,
      activeArrearsMonths: arrears.activeArrearsMonths,
      frozenArrearsMonths,
      remainingArrearsMonths: arrears.arrears.length,
      totalActiveArrearsAmountSen: arrears.totalActiveAmountSen
    };
  });
}

function expenseLine(
  transaction: MonthlyReportCashTransactionInput,
  categoryNames: ReadonlyMap<number, string>
): MonthlyReportExpenseLine {
  return {
    id: transaction.id,
    txDate: transaction.txDate,
    label: transaction.entryKind === 'reversal' ? 'Koreksi pengeluaran' : 'Pengeluaran',
    categoryId: transaction.categoryId,
    categoryName: transaction.categoryId === null ? 'Tanpa kategori' : categoryNames.get(transaction.categoryId) ?? 'Tanpa kategori',
    accountId: transaction.accountId,
    accountLabel: publicAccountLabel(transaction.accountId),
    description: transaction.description,
    amountSen: transaction.amountSen,
    entryKind: transaction.entryKind,
    reversesTxId: transaction.reversesTxId
  };
}

function emptyAccountSection(accountId: string): MonthlyReportAccountSection {
  return {
    accountId,
    label: publicAccountLabel(accountId),
    receipts: {
      duesSen: 0,
      additionalDuesSen: 0,
      uniqueCodeSen: 0,
      paymentCorrections: [],
      otherIncome: [],
      totalSen: 0
    },
    expenses: {
      byCategory: [],
      totalSen: 0
    }
  };
}

function publicAccountLabel(accountId: string): string {
  if (accountId === 'bca') {
    return 'Rekening BCA';
  }
  if (accountId === 'cash') {
    return 'Cash';
  }
  return `Akun ${accountId}`;
}

function validateSettings(settings: MonthlyReportSettings) {
  for (const [key, value] of Object.entries({
    billingOpenDay: settings.billingOpenDay,
    bookCutoffDay: settings.bookCutoffDay,
    dueDay: settings.dueDay,
    monthlyFeeSen: settings.monthlyFeeSen
  })) {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`Pengaturan ${key} harus berupa integer sen atau angka hari yang valid.`);
    }
  }
}

function validateInputs(input: MonthlyReportInput) {
  const accountIds = new Set<string>();
  for (const account of input.accounts) {
    if (!account.id) {
      throw new Error('Akun kas wajib memiliki id.');
    }
    if (accountIds.has(account.id)) {
      throw new Error('Akun kas ganda.');
    }
    accountIds.add(account.id);
    requireSafeSen(account.openingBalanceSen, 'saldo awal');
  }

  for (const payment of input.payments) {
    if (!isValidDate(payment.paidOn)) {
      throw new Error('Tanggal payment harus memakai format YYYY-MM-DD yang valid.');
    }
    requireSafeSen(payment.amountSen, 'nominal payment');
    if (!accountIds.has(payment.accountId)) {
      throw new Error(`Akun kas tidak dikenal: ${payment.accountId}.`);
    }
    if (payment.entryKind === 'normal' && payment.amountSen <= 0) {
      throw new Error('Nominal payment normal harus positif.');
    }
    if (payment.entryKind === 'reversal' && payment.amountSen >= 0) {
      throw new Error('Nominal reversal payment harus negatif.');
    }
    for (const allocation of payment.allocations) {
      if (!isValidMonth(allocation.billMonth)) {
        throw new Error('Bulan alokasi payment harus memakai format YYYY-MM.');
      }
      requireSafeSen(allocation.amountSen, 'nominal alokasi');
    }
  }

  for (const transaction of input.cashTransactions) {
    if (!isValidDate(transaction.txDate)) {
      throw new Error('Tanggal transaksi kas harus memakai format YYYY-MM-DD yang valid.');
    }
    requireSafeSen(transaction.amountSen, 'nominal transaksi kas');
    if (!accountIds.has(transaction.accountId)) {
      throw new Error(`Akun kas tidak dikenal: ${transaction.accountId}.`);
    }
    if (transaction.transferToAccountId !== null && !accountIds.has(transaction.transferToAccountId)) {
      throw new Error(`Akun kas tidak dikenal: ${transaction.transferToAccountId}.`);
    }
    if (transaction.entryKind === 'normal' && transaction.amountSen <= 0) {
      throw new Error('Nominal transaksi kas normal harus positif.');
    }
    if (transaction.entryKind === 'reversal' && transaction.amountSen >= 0) {
      throw new Error('Nominal reversal transaksi kas harus negatif.');
    }
  }

  for (const household of input.households) {
    if (!isValidMonth(household.billingStartMonth)) {
      throw new Error('Bulan mulai iuran household harus memakai format YYYY-MM.');
    }
    if (!Number.isSafeInteger(household.openingArrearsMonths) || household.openingArrearsMonths < 0) {
      throw new Error('Saldo awal tunggakan household tidak valid.');
    }
    for (const change of household.statusChanges) {
      if (!isValidMonth(change.effectiveMonth)) {
        throw new Error('Bulan status household harus memakai format YYYY-MM.');
      }
    }
  }
}

function requireSafeSen(value: number, label: string) {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Nominal ${label} harus berupa integer sen.`);
  }
}

function addSen(left: number, right: number): number {
  const result = left + right;
  if (!Number.isSafeInteger(result)) {
    throw new Error('Hasil hitung integer sen melebihi batas aman.');
  }
  return result;
}

function assertLedgerSafe(ledger: ReturnType<typeof calculateCashLedger>) {
  for (const total of [ledger.totalOpeningBalanceSen, ledger.totalIncomeSen, ledger.totalExpenseSen, ledger.totalClosingBalanceSen]) {
    requireSafeSen(total, 'total ledger');
  }
  for (const account of ledger.accounts) {
    for (const value of [account.openingBalanceSen, account.incomeSen, account.expenseSen, account.transferInSen, account.transferOutSen, account.closingBalanceSen]) {
      requireSafeSen(value, 'saldo ledger');
    }
  }
}

function compareByDateThenId(field: 'paidOn' | 'txDate') {
  return <T extends Record<'id', number> & Partial<Record<'paidOn' | 'txDate', string>>>(left: T, right: T) => {
    const leftDate = left[field] ?? '';
    const rightDate = right[field] ?? '';
    return leftDate.localeCompare(rightDate) || left.id - right.id;
  };
}
