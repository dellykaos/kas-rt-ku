import { asc } from 'drizzle-orm';
import type { AppDatabase } from './db/index.js';
import { accounts, cashTransactions, expenseCategories, households, householdStatusChanges, paymentAllocations, payments, reportAssets } from './db/schema.js';
import { buildMonthlyReport, type MonthlyReportInput, type MonthlyReportResult, type MonthlyReportSettings } from '../shared/monthly-report.js';
import { readCashOpening } from './cash-book.js';

export function buildMonthlyReportFromDb(
  db: AppDatabase,
  input: {
    month: string;
    settings: MonthlyReportSettings;
    signature: { place: string; date: string };
  }
): MonthlyReportResult {
  const opening = readCashOpening(db);
  const accountRows = db.select({
    id: accounts.id,
    openingBalanceSen: accounts.openingBalanceSen
  }).from(accounts).orderBy(asc(accounts.id)).all();

  const paymentRows = db.select({
    id: payments.id,
    householdId: payments.householdId,
    accountId: payments.accountId,
    paidOn: payments.paidOn,
    amountSen: payments.amountSen,
    entryKind: payments.entryKind,
    reversesPaymentId: payments.reversesPaymentId
  }).from(payments).orderBy(asc(payments.id)).all();
  const allocationRows = db.select({
    paymentId: paymentAllocations.paymentId,
    billMonth: paymentAllocations.billMonth,
    amountSen: paymentAllocations.amountSen,
    isOpeningArrears: paymentAllocations.isOpeningArrears
  }).from(paymentAllocations).orderBy(asc(paymentAllocations.id)).all();
  const allocationsByPayment = new Map<number, typeof allocationRows>();
  for (const allocation of allocationRows) {
    const rows = allocationsByPayment.get(allocation.paymentId) ?? [];
    rows.push(allocation);
    allocationsByPayment.set(allocation.paymentId, rows);
  }

  const transactionRows = db.select({
    id: cashTransactions.id,
    txDate: cashTransactions.txDate,
    kind: cashTransactions.kind,
    accountId: cashTransactions.accountId,
    transferToAccountId: cashTransactions.transferToAccountId,
    categoryId: cashTransactions.categoryId,
    description: cashTransactions.description,
    amountSen: cashTransactions.amountSen,
    entryKind: cashTransactions.entryKind,
    reversesTxId: cashTransactions.reversesTxId
  }).from(cashTransactions).orderBy(asc(cashTransactions.id)).all();

  const householdRows = db.select({
    id: households.id,
    label: households.label,
    billingStartMonth: households.billingStartMonth,
    openingArrearsMonths: households.openingArrearsMonths
  }).from(households).orderBy(asc(households.houseNumber), asc(households.houseLetter)).all();
  const statusRows = db.select({
    householdId: householdStatusChanges.householdId,
    status: householdStatusChanges.status,
    effectiveMonth: householdStatusChanges.effectiveMonth
  }).from(householdStatusChanges).orderBy(asc(householdStatusChanges.effectiveMonth)).all();
  const statusesByHousehold = new Map<number, typeof statusRows>();
  for (const status of statusRows) {
    const rows = statusesByHousehold.get(status.householdId) ?? [];
    rows.push(status);
    statusesByHousehold.set(status.householdId, rows);
  }

  const reportInput: MonthlyReportInput = {
    month: input.month,
    opening: {
      status: opening.status,
      month: opening.month
    },
    settings: input.settings,
    accounts: accountRows,
    payments: paymentRows.map((payment) => ({
      ...payment,
      allocations: (allocationsByPayment.get(payment.id) ?? []).map((allocation) => ({
        billMonth: allocation.billMonth,
        amountSen: allocation.amountSen,
        isOpeningArrears: allocation.isOpeningArrears
      }))
    })),
    cashTransactions: transactionRows,
    expenseCategories: db.select({
      id: expenseCategories.id,
      name: expenseCategories.name
    }).from(expenseCategories).orderBy(asc(expenseCategories.id)).all(),
    reportAssets: {
      logoLeft: db.select({ slot: reportAssets.slot }).from(reportAssets).all().some((row) => row.slot === 'logo_left'),
      logoRight: db.select({ slot: reportAssets.slot }).from(reportAssets).all().some((row) => row.slot === 'logo_right')
    },
    households: householdRows.map((household) => ({
      ...household,
      statusChanges: (statusesByHousehold.get(household.id) ?? []).map((status) => ({
        status: status.status,
        effectiveMonth: status.effectiveMonth
      }))
    })),
    signature: input.signature
  };

  return buildMonthlyReport(reportInput);
}
