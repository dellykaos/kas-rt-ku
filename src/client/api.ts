export type {
  MonthlyReportAccountSection,
  MonthlyReportResult,
  MonthlyReportReady
} from '../shared/monthly-report.js';


export type UserRole = 'bendahara' | 'rt' | 'viewer';

export type SessionUser = {
  id: number;
  username: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
};

export type HouseStatus = 'dihuni' | 'kosong' | 'disita';

export type HouseholdStatusChange = {
  id: number;
  status: HouseStatus;
  effective_month: string;
};

export type Household = {
  id: number;
  house_number: number;
  house_letter: string;
  label: string;
  unique_code: number;
  head_name: string;
  wa_phone: string | null;
  billing_start_month: string;
  opening_arrears_months: number;
  created_at: string;
  status_changes: HouseholdStatusChange[];
};


export type HouseholdMonthlyHistoryStatus = 'paid_historical' | 'unpaid' | 'vacant_not_billed' | 'pre_occupancy_not_billed';

export type HouseholdMonthlyHistoryResponse = {
  household_id: number;
  label: 'riwayat dari rekap, bukan kas';
  history: Array<{ bill_month: string; semantic_status: HouseholdMonthlyHistoryStatus }>;
};

export type HouseholdPayload = {
  house_number: number;
  house_letter: string;
  head_name: string;
  wa_phone: string | null;
  billing_start_month: string;
  opening_arrears_months: number;
};

export type HouseholdImportResult = {
  accepted_count: number;
  rejected_count: number;
  rejected: Array<{ row_number: number; reason: string }>;
};


export type Account = {
  id: string;
  name: string;
};

export type PaymentAllocation = {
  bill_month: string;
  amount_sen: number;
  is_opening_arrears: boolean;
};

export type PaymentPreview = {
  household_id: number;
  amount_sen: number;
  allocations: PaymentAllocation[];
};

export type PaymentEntry = {
  id: number;
  household_id: number;
  household_label: string;
  head_name: string;
  wa_phone: string | null;
  paid_on: string;
  months_count: number;
  amount_sen: number;
  method: 'transfer' | 'cash';
  account_id: string;
  account_name: string;
  entry_kind: 'normal' | 'reversal';
  reverses_payment_id: number | null;
  reversed_by_payment_id: number | null;
  recorded_by: number;
  recorded_by_username: string;
  created_at: string;
  allocations: PaymentAllocation[];
};

export type ArrearsMonthEntry = {
  month: string;
  amount_sen: number;
  is_opening_arrears: boolean;
  frozen: boolean;
};

export type ArrearsRow = {
  household_id: number;
  household_label: string;
  head_name: string;
  arrears: ArrearsMonthEntry[];
  arrears_months: number;
  total_amount_sen: number;
  running: { month: string; amount_sen: number } | null;
};

export type ArrearsResponse = {
  date: string;
  households: ArrearsRow[];
};

export type ReminderArrearsEntry = {
  month: string;
  amount_sen: number;
  is_opening_arrears: boolean;
};

export type ReminderRow = {
  household_id: number;
  household_label: string;
  head_name: string;
  wa_phone: string | null;
  unique_code: number;
  arrears: ReminderArrearsEntry[];
  running: { month: string; amount_sen: number } | null;
  total_amount_sen: number;
  transfer_amount_sen: number;
  message: string;
  wa_url: string | null;
  last_reminded_at: string | null;
  warned_recently: boolean;
};

export type RemindersResponse = {
  date: string;
  due_day: number;
  billing_open_day: number;
  book_cutoff_day: number;
  bca_account_no: string;
  bca_account_name: string;
  last_bank_import_at: string | null;
  households: ReminderRow[];
};

export type SenderAlias = {
  id: number;
  sender_name: string;
  household_id: number;
  created_at: string;
};

export type BankTxMatch = {
  id: number;
  dedupe_key: string;
  tx_date: string;
  amount_sen: number;
  book_month: string;
  status: 'auto' | 'manual' | 'confirmed';
  match_reason: string;
  household_id: number | null;
  household_label: string | null;
  months_count: number | null;
  payment_id: number | null;
  created_at: string;
  resolved_at: string | null;
};

export type BankImportResponse = {
  import_id: number;
  auto_count: number;
  manual_count: number;
  duplicate_count: number;
  pending_count: number;
  discarded_count: number;
  auto: BankTxMatch[];
  manual: BankTxMatch[];
};

export type DuesSummaryTopArrears = {
  household_id: number;
  label: string;
  arrears_months: number;
  total_amount_sen: number;
};

export type DuesSummary = {
  date: string;
  book_month: string;
  household_count: number;
  billed_month: string | null;
  due_date: string | null;
  cycle_status: 'open' | 'due_passed' | 'no_cycle';
  billed_count: number;
  paid_count: number;
  running_count: number;
  running_amount_sen: number;
  arrears_households: number;
  arrears_amount_sen: number;
  coverage_ratio: number;
  top_arrears: DuesSummaryTopArrears[];
};

export type Settings = {
  billing_open_day: number;
  due_day: number;
  book_cutoff_day: number;
  monthly_fee_sen: number;
  bca_account_no: string;
  bca_account_name: string;
  treasurer_name: string;
  deputy_name: string;
  ketua_rt_name: string;
  report_kop_line_1: string;
  report_kop_line_2: string;
  report_kop_line_3: string;
  report_kop_line_4: string;
  report_title_name: string;
  wa_reminder_template: string;
};


export type CashOpeningBalance = {
  accountId: string;
  openingBalanceSen: number;
};

export type CashOpeningResponse = {
  status: 'unconfigured' | 'confirmed';
  month: string | null;
  balances: CashOpeningBalance[];
  confirmedAt: string | null;
};

export type ExpenseCategory = {
  id: number;
  name: string;
};

export type CashTransactionEntry = {
  id: number;
  txDate: string;
  accountId: string;
  kind: 'expense' | 'other_income' | 'transfer';
  categoryId: number | null;
  description: string;
  amountSen: number;
  transferToAccountId: string | null;
  entryKind: 'normal' | 'reversal';
  reversesTxId: number | null;
  reversedByTxId: number | null;
  recordedBy: number;
  createdAt: string;
  hasReceipt: boolean;
};

export type CashBookAccount = {
  accountId: string;
  openingBalanceSen: number;
  incomeSen: number;
  expenseSen: number;
  transferInSen: number;
  transferOutSen: number;
  closingBalanceSen: number;
};

export type CashBookResponse =
  | { status: 'unconfigured'; month: string }
  | { status: 'before_opening'; month: string; openingMonth: string; message: string }
  | {
      status: 'confirmed';
      month: string;
      startDate: string;
      endDate: string;
      accounts: CashBookAccount[];
      totalOpeningBalanceSen: number;
      totalIncomeSen: number;
      totalExpenseSen: number;
      totalClosingBalanceSen: number;
    };

export type CashSummaryDaily = {
  date: string;
  state: 'observed' | 'not_yet';
  incomeSen: number | null;
  expenseSen: number | null;
};

export type CashSummaryTransaction = {
  id: string;
  date: string;
  accountIds: string[];
  kind: 'dues' | 'other_income' | 'expense' | 'transfer' | 'payment_reversal' | 'cash_reversal';
  amountSen: number;
  entryKind: 'normal' | 'reversal';
  reversesId: string | null;
  safeDescription: string;
};

export type CashSummaryAccount = {
  accountId: string;
  label: string;
  openingBalanceSen: number;
  incomeSen: number;
  expenseSen: number;
  transferNetSen: number;
  closingBalanceSen: number;
};

export type CashSummary =
  | { status: 'unconfigured'; openingMonth: null; message: string }
  | { status: 'before_opening'; openingMonth: string; message: string }
  | {
      status: 'ready';
      openingMonth: string;
      period: { month: string; startDate: string; endDate: string };
      asOfDate: string;
      generatedAt: string;
      totals: {
        openingBalanceSen: number;
        incomeSen: number;
        expenseSen: number;
        closingBalanceSen: number;
      };
      accounts: CashSummaryAccount[];
      daily: CashSummaryDaily[];
      expensesByCategory: Array<{ categoryId: number | null; label: string; amountSen: number }>;
      recentTransactions: CashSummaryTransaction[];
    };

export class ApiError extends Error {
  status: number;
  field?: string;

  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers
    }
  });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event('kasrt:unauthorized'));
    }
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Permintaan gagal.';
    const field = body && typeof body === 'object' && 'field' in body && typeof body.field === 'string'
      ? body.field
      : undefined;
    throw new ApiError(response.status, message, field);
  }
  return body as T;
}

export async function uploadCashTransactionReceipt(transactionId: number, receipt: Blob): Promise<CashTransactionEntry> {
  const formData = new FormData();
  formData.append('receipt', receipt, 'nota.jpg');
  const response = await fetch(`/api/cash-transactions/${transactionId}/receipt`, {
    method: 'POST',
    body: formData
  });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event('kasrt:unauthorized'));
    }
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Foto nota tidak dapat diunggah.';
    throw new ApiError(response.status, message);
  }
  return body as CashTransactionEntry;
}

export async function uploadReportLogo(side: 'left' | 'right', logo: File): Promise<void> {
  const formData = new FormData();
  formData.append('logo', logo, logo.name || `logo-${side}`);
  const response = await fetch(`/api/settings/report-logo/${side}`, {
    method: 'PUT',
    body: formData
  });
  const body: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Logo tidak dapat disimpan.';
    throw new ApiError(response.status, message);
  }
}

export async function deleteReportLogo(side: 'left' | 'right'): Promise<void> {
  const response = await fetch(`/api/settings/report-logo/${side}`, { method: 'DELETE' });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => ({}));
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Logo tidak dapat dihapus.';
    throw new ApiError(response.status, message);
  }
}

export async function fetchReportLogo(side: 'left' | 'right'): Promise<string | null> {
  const response = await fetch(`/api/settings/report-logo/${side}`);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new ApiError(response.status, 'Logo tidak dapat dimuat.');
  }
  return URL.createObjectURL(await response.blob());
}
