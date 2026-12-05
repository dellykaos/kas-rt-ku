import { isValidDate, isValidMonth, type BillingSettings } from './domain.js';

export type CashLedgerAccountInput = {
  id: string;
  openingBalanceSen: number;
};

export type CashLedgerPaymentInput = {
  accountId: string;
  paidOn: string;
  amountSen: number;
};

export type CashLedgerTransactionInput = {
  txDate: string;
  kind: 'expense' | 'other_income' | 'transfer';
  accountId: string;
  transferToAccountId: string | null;
  amountSen: number;
};

export type CashLedgerAccountResult = {
  accountId: string;
  openingBalanceSen: number;
  incomeSen: number;
  expenseSen: number;
  transferInSen: number;
  transferOutSen: number;
  closingBalanceSen: number;
};

export type CashLedgerResult = {
  status: 'confirmed';
  month: string;
  startDate: string;
  endDate: string;
  accounts: CashLedgerAccountResult[];
  totalOpeningBalanceSen: number;
  totalIncomeSen: number;
  totalExpenseSen: number;
  totalClosingBalanceSen: number;
};

type AccountAccumulator = CashLedgerAccountResult;

export function cashBookPeriod(month: string, settings: BillingSettings): { startDate: string; endDate: string } {
  if (!isValidMonth(month)) {
    throw new Error('Bulan buku harus memakai format YYYY-MM.');
  }
  if (!Number.isInteger(settings.bookCutoffDay) || settings.bookCutoffDay < 1 || settings.bookCutoffDay > 28) {
    throw new Error('Tanggal cutoff buku harus berupa integer 1 sampai 28.');
  }
  const [year, monthNumber] = month.split('-').map(Number);
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const daysInPreviousMonth = new Date(year, monthNumber - 1, 0).getDate();
  const cutoffPlusOne = settings.bookCutoffDay + 1;
  const startDate = cutoffPlusOne <= daysInPreviousMonth
    ? formatDateParts(year, monthNumber - 1, cutoffPlusOne)
    : formatDateParts(year, monthNumber, 1);
  const endDate = formatDateParts(year, monthNumber, Math.min(settings.bookCutoffDay, daysInMonth));
  return { startDate, endDate };
}

function formatDateParts(year: number, monthNumber: number, day: number): string {
  const date = new Date(year, monthNumber - 1, day);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function calculateCashLedger(input: {
  openingMonth: string;
  period: string;
  settings: BillingSettings;
  accounts: readonly CashLedgerAccountInput[];
  payments: readonly CashLedgerPaymentInput[];
  cashTransactions: readonly CashLedgerTransactionInput[];
  asOfDate?: string;
}): CashLedgerResult {
  if (!isValidMonth(input.openingMonth)) {
    throw new Error('Bulan awal pembukuan kas tidak valid.');
  }
  if (input.period < input.openingMonth) {
    throw new Error('BEFORE_CASH_OPENING');
  }
  const period = cashBookPeriod(input.period, input.settings);
  const openingPeriod = cashBookPeriod(input.openingMonth, input.settings);
  const effectiveEndDate = input.asOfDate !== undefined && input.asOfDate < period.endDate
    ? input.asOfDate
    : period.endDate;
  if (input.asOfDate !== undefined && !isValidDate(input.asOfDate)) {
    throw new Error('Tanggal posisi kas harus memakai format YYYY-MM-DD yang valid.');
  }

  const states = new Map<string, AccountAccumulator>();
  for (const account of input.accounts) {
    states.set(account.id, {
      accountId: account.id,
      openingBalanceSen: account.openingBalanceSen,
      incomeSen: 0,
      expenseSen: 0,
      transferInSen: 0,
      transferOutSen: 0,
      closingBalanceSen: account.openingBalanceSen
    });
  }

  const applyPayment = (payment: CashLedgerPaymentInput, inPeriod: boolean) => {
    const state = requireAccount(states, payment.accountId);
    if (inPeriod) {
      state.incomeSen += payment.amountSen;
    } else {
      state.openingBalanceSen += payment.amountSen;
    }
  };

  const applyCashTransaction = (transaction: CashLedgerTransactionInput, inPeriod: boolean) => {
    const source = requireAccount(states, transaction.accountId);
    const amount = transaction.amountSen;
    const addOpeningOrMutation = (state: AccountAccumulator, amountSen: number, field: 'incomeSen' | 'expenseSen' | 'transferInSen' | 'transferOutSen') => {
      if (inPeriod) {
        state[field] += amountSen;
      } else {
        const balanceDelta = field === 'expenseSen' || field === 'transferOutSen' ? -amountSen : amountSen;
        state.openingBalanceSen += balanceDelta;
      }
    };

    if (transaction.kind === 'expense') {
      addOpeningOrMutation(source, amount, 'expenseSen');
      return;
    }
    if (transaction.kind === 'other_income') {
      addOpeningOrMutation(source, amount, 'incomeSen');
      return;
    }

    if (!transaction.transferToAccountId) {
      throw new Error('Transfer kas harus memiliki akun tujuan.');
    }
    const destination = requireAccount(states, transaction.transferToAccountId);
    addOpeningOrMutation(source, amount, 'transferOutSen');
    addOpeningOrMutation(destination, amount, 'transferInSen');
  };

  for (const payment of input.payments) {
    if (payment.paidOn < openingPeriod.startDate) {
      continue;
    }
    if (payment.paidOn < period.startDate) {
      applyPayment(payment, false);
    } else if (payment.paidOn <= effectiveEndDate) {
      applyPayment(payment, true);
    }
  }

  for (const transaction of input.cashTransactions) {
    if (transaction.txDate < openingPeriod.startDate) {
      continue;
    }
    if (transaction.txDate < period.startDate) {
      applyCashTransaction(transaction, false);
    } else if (transaction.txDate <= effectiveEndDate) {
      applyCashTransaction(transaction, true);
    }
  }

  const accounts = [...states.values()].map((state) => ({
    accountId: state.accountId,
    openingBalanceSen: state.openingBalanceSen,
    incomeSen: state.incomeSen,
    expenseSen: state.expenseSen,
    transferInSen: state.transferInSen,
    transferOutSen: state.transferOutSen,
    closingBalanceSen: state.openingBalanceSen + state.incomeSen - state.expenseSen - state.transferOutSen + state.transferInSen
  }));

  return {
    status: 'confirmed',
    month: input.period,
    startDate: period.startDate,
    endDate: period.endDate,
    accounts,
    totalOpeningBalanceSen: accounts.reduce((total, row) => total + row.openingBalanceSen, 0),
    totalIncomeSen: accounts.reduce((total, row) => total + row.incomeSen, 0),
    totalExpenseSen: accounts.reduce((total, row) => total + row.expenseSen, 0),
    totalClosingBalanceSen: accounts.reduce((total, row) => total + row.closingBalanceSen, 0)
  };
}

function requireAccount(states: Map<string, AccountAccumulator>, accountId: string): AccountAccumulator {
  const state = states.get(accountId);
  if (!state) {
    throw new Error(`Akun kas tidak dikenal: ${accountId}.`);
  }
  return state;
}
