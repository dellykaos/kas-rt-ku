import type { MonthlyReportReady } from './monthly-report.js';

type Full = MonthlyReportReady;

export type ViewerPaymentCorrectionLine = Pick<Full['bca']['receipts']['paymentCorrections'][number], 'paidOn' | 'label' | 'amountSen'>;
export type ViewerOtherIncomeLine = Pick<Full['bca']['receipts']['otherIncome'][number], 'txDate' | 'label' | 'amountSen'>;
export type ViewerExpenseLine = Pick<Full['bca']['expenses']['byCategory'][number]['items'][number], 'txDate' | 'label' | 'amountSen'>;
export type ViewerExpenseDetailLine = Pick<Full['expenseDetails'][number], 'txDate' | 'label' | 'accountLabel' | 'amountSen'>;
export type ViewerTransferLine = Pick<Full['transfers'][number], 'txDate' | 'fromLabel' | 'toLabel' | 'amountSen'> & { label: string };

export type ViewerReportAccount = {
  accountId: string;
  label: string;
  receipts: {
    duesSen: number;
    additionalDuesSen: number;
    uniqueCodeSen: number;
    paymentCorrections: ViewerPaymentCorrectionLine[];
    otherIncome: ViewerOtherIncomeLine[];
    totalSen: number;
  };
  expenses: {
    byCategory: Array<{
      categoryName: string;
      totalSen: number;
      items: ViewerExpenseLine[];
    }>;
    totalSen: number;
  };
};

export type ViewerHouseholdStatus = Pick<Full['householdStatuses'][number], 'label' | 'status' | 'remainingArrearsMonths' | 'totalActiveArrearsAmountSen'>;

export type ViewerMonthlyReportReady = Omit<Full, 'bca' | 'cash' | 'transfers' | 'signature' | 'expenseDetails' | 'householdStatuses'> & {
  projection: 'viewer';
  bca: ViewerReportAccount;
  cash: ViewerReportAccount;
  transfers: ViewerTransferLine[];
  signature: Pick<Full['signature'], 'place' | 'date'>;
  expenseDetails: ViewerExpenseDetailLine[];
  householdStatuses: ViewerHouseholdStatus[];
};

export type ReportReadyForRole = MonthlyReportReady | ViewerMonthlyReportReady;

function projectAccount(account: Full['bca']): ViewerReportAccount {
  return {
    accountId: account.accountId,
    label: account.label,
    receipts: {
      duesSen: account.receipts.duesSen,
      additionalDuesSen: account.receipts.additionalDuesSen,
      uniqueCodeSen: account.receipts.uniqueCodeSen,
      paymentCorrections: account.receipts.paymentCorrections.map((row) => ({
        paidOn: row.paidOn,
        label: row.label,
        amountSen: row.amountSen
      })),
      otherIncome: account.receipts.otherIncome.map((row) => ({
        txDate: row.txDate,
        label: row.label,
        amountSen: row.amountSen
      })),
      totalSen: account.receipts.totalSen
    },
    expenses: {
      byCategory: account.expenses.byCategory.map((category) => ({
        categoryName: category.categoryName,
        totalSen: category.totalSen,
        items: category.items.map((item) => ({
          txDate: item.txDate,
          label: item.label,
          amountSen: item.amountSen
        }))
      })),
      totalSen: account.expenses.totalSen
    }
  };
}

export function projectMonthlyReportForViewer(report: MonthlyReportReady): ViewerMonthlyReportReady {
  return {
    projection: 'viewer',
    status: report.status,
    branding: report.branding,
    title: report.title,
    month: report.month,
    monthlyFeeSen: report.monthlyFeeSen,
    period: report.period,
    openingBalances: report.openingBalances,
    bca: projectAccount(report.bca),
    cash: projectAccount(report.cash),
    transfers: report.transfers.map((transfer) => ({
      txDate: transfer.txDate,
      fromLabel: transfer.fromLabel,
      toLabel: transfer.toLabel,
      amountSen: transfer.amountSen,
      label: transfer.entryKind === 'reversal' ? 'Koreksi pindah dana' : 'Pindah dana'
    })),
    transfersTotalSen: report.transfersTotalSen,
    closingBalances: report.closingBalances,
    signature: {
      place: report.signature.place,
      date: report.signature.date
    },
    expenseDetails: report.expenseDetails.map((expense) => ({
      txDate: expense.txDate,
      label: expense.label,
      accountLabel: expense.accountLabel,
      amountSen: expense.amountSen
    })),
    expenseDetailsTotalSen: report.expenseDetailsTotalSen,
    householdStatuses: report.householdStatuses.map((household) => ({
      label: household.label,
      status: household.status,
      remainingArrearsMonths: household.remainingArrearsMonths,
      totalActiveArrearsAmountSen: household.totalActiveArrearsAmountSen
    })),
    crossCheck: { ...report.crossCheck }
  };
}
