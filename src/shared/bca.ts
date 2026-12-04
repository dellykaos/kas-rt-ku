import { bookMonth } from './domain.js';

export type BcaDirection = 'CR' | 'DB';

export type BcaParsedTransaction = {
  txDate: string | null;
  rawDate: string;
  description: string;
  branch: string;
  amountSen: number;
  direction: BcaDirection;
  balanceSen: number;
  lineNumber: number;
};

export type BcaFooter = {
  openingBalanceSen: number;
  creditSen: number;
  debitSen: number;
  closingBalanceSen: number;
};

export type BcaParseSuccess = {
  transactions: BcaParsedTransaction[];
  pendingCount: number;
  footer: BcaFooter;
};

export type BcaImportHousehold = {
  id: number;
  label: string;
  uniqueCode: number;
};

export type BcaSenderAlias = {
  senderName: string;
  householdId: number;
};

export type BcaImportContext = {
  households: readonly BcaImportHousehold[];
  senderAliases: readonly BcaSenderAlias[];
  monthlyFeeSen: number;
  billingOpenDay: number;
  bookCutoffDay: number;
};

export type BcaMatchReason =
  | 'unique-code'
  | 'unique-code-remainder'
  | 'rounded-amount'
  | 'transfer-note'
  | 'sender-alias'
  | 'debit'
  | 'other-credit'
  | 'pending';

export type BcaClassification = 'auto' | 'manual' | 'discarded' | 'pending';

export type BcaClassifiedTransaction = BcaParsedTransaction & {
  classification: BcaClassification;
  matchReason: BcaMatchReason;
  householdId: number | null;
  householdLabel: string | null;
  monthsCount: number | null;
  bookMonth: string | null;
  senderName: string | null;
  dedupeKey: string;
};

export type SanitizedBcaImportRow = {
  dedupe_key: string;
  tx_date: string;
  amount_sen: number;
  book_month: string;
  classification: 'auto' | 'manual';
  match_reason: BcaMatchReason;
  household_id: number | null;
  months_count: number | null;
};

export type BcaImportPayload = {
  rows: SanitizedBcaImportRow[];
  pending_count: number;
  discarded_count: number;
};

export type PreparedBcaImport = {
  transactions: BcaClassifiedTransaction[];
  payload: BcaImportPayload;
  summary: {
    autoCount: number;
    manualCount: number;
    discardedCount: number;
    pendingCount: number;
  };
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseBcaCsv(csv: string): Result<BcaParseSuccess> {
  const lines = csv.split(/\r?\n/);
  const transactions: BcaParsedTransaction[] = [];
  const footer: Partial<BcaFooter> = {};

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      continue;
    }
    const lineNumber = index + 1;
    if (line.startsWith('Saldo Awal,=,')) {
      const openingBalanceSen = parseFooterAmount(line);
      if (openingBalanceSen === null) {
        return { ok: false, error: 'File ditolak: footer Saldo Awal tidak valid.' };
      }
      footer.openingBalanceSen = openingBalanceSen;
      continue;
    }
    if (line.startsWith('Kredit,=,')) {
      const creditSen = parseFooterAmount(line);
      if (creditSen === null) {
        return { ok: false, error: 'File ditolak: footer Kredit tidak valid.' };
      }
      footer.creditSen = creditSen;
      continue;
    }
    if (line.startsWith('Debet,=,')) {
      const debitSen = parseFooterAmount(line);
      if (debitSen === null) {
        return { ok: false, error: 'File ditolak: footer Debet tidak valid.' };
      }
      footer.debitSen = debitSen;
      continue;
    }
    if (line.startsWith('Saldo Akhir,=,')) {
      const closingBalanceSen = parseFooterAmount(line);
      if (closingBalanceSen === null) {
        return { ok: false, error: 'File ditolak: footer Saldo Akhir tidak valid.' };
      }
      footer.closingBalanceSen = closingBalanceSen;
      continue;
    }
    if (!line.startsWith("'")) {
      continue;
    }

    const parsed = parseTransactionLine(line, lineNumber);
    if (!parsed.ok) {
      return parsed;
    }
    transactions.push(parsed.value);
  }

  if (transactions.length === 0) {
    return { ok: false, error: 'File ditolak: tidak ada baris transaksi BCA.' };
  }
  if (footer.openingBalanceSen === undefined || footer.creditSen === undefined || footer.debitSen === undefined || footer.closingBalanceSen === undefined) {
    return { ok: false, error: 'File ditolak: footer saldo BCA tidak lengkap.' };
  }

  const completeFooter = footer as BcaFooter;
  if (completeFooter.openingBalanceSen + completeFooter.creditSen - completeFooter.debitSen !== completeFooter.closingBalanceSen) {
    return { ok: false, error: 'File ditolak: saldo awal + kredit − debet tidak sama dengan saldo akhir.' };
  }

  const creditTotal = transactions
    .filter((transaction) => transaction.direction === 'CR')
    .reduce((total, transaction) => total + transaction.amountSen, 0);
  const debitTotal = transactions
    .filter((transaction) => transaction.direction === 'DB')
    .reduce((total, transaction) => total + transaction.amountSen, 0);
  if (creditTotal !== completeFooter.creditSen || debitTotal !== completeFooter.debitSen) {
    return { ok: false, error: 'File ditolak: total transaksi tidak sama dengan footer kredit/debet.' };
  }

  return {
    ok: true,
    value: {
      transactions,
      pendingCount: transactions.filter((transaction) => transaction.txDate === null).length,
      footer: completeFooter
    }
  };
}

function parseTransactionLine(line: string, lineNumber: number): Result<BcaParsedTransaction> {
  const fields = line.split(',');
  if (fields.length < 6) {
    return { ok: false, error: `File ditolak: baris ${lineNumber} tidak memiliki kolom transaksi lengkap.` };
  }

  const rawDate = fields[0].trim().replace(/^'/, '');
  const balanceRaw = fields.at(-1)?.trim() ?? '';
  const directionRaw = fields.at(-2)?.trim() ?? '';
  const amountRaw = fields.at(-3)?.trim() ?? '';
  const branch = fields.at(-4)?.trim().replace(/^'/, '') ?? '';
  const description = fields.slice(1, -4).join(',').trim();

  if (directionRaw !== 'CR' && directionRaw !== 'DB') {
    return { ok: false, error: `File ditolak: arah transaksi pada baris ${lineNumber} tidak dikenal.` };
  }
  const amountSen = parseBcaAmount(amountRaw);
  const balanceSen = parseBcaAmount(balanceRaw);
  if (amountSen === null || balanceSen === null) {
    return { ok: false, error: `File ditolak: nominal pada baris ${lineNumber} tidak valid.` };
  }

  let txDate: string | null = null;
  if (rawDate !== 'PEND') {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(rawDate);
    if (!match) {
      return { ok: false, error: `File ditolak: tanggal pada baris ${lineNumber} tidak valid.` };
    }
    txDate = `${match[3]}-${match[2]}-${match[1]}`;
  }

  return {
    ok: true,
    value: {
      txDate,
      rawDate,
      description,
      branch,
      amountSen,
      direction: directionRaw,
      balanceSen,
      lineNumber
    }
  };
}

function parseBcaAmount(value: string): number | null {
  if (!/^\d+\.\d{2}$/.test(value)) {
    return null;
  }
  const [rupiah, sen] = value.split('.').map(Number);
  return rupiah * 100 + sen;
}

function parseFooterAmount(line: string): number | null {
  const value = line.split(',').at(-1)?.trim() ?? '';
  return parseBcaAmount(value);
}

export async function prepareBcaImport(csv: string, context: BcaImportContext): Promise<Result<PreparedBcaImport>> {
  const parsed = parseBcaCsv(csv);
  if (!parsed.ok) {
    return parsed;
  }
  if (!Number.isInteger(context.monthlyFeeSen) || context.monthlyFeeSen <= 0) {
    return { ok: false, error: 'Iuran bulanan harus berupa integer sen positif.' };
  }

  const transactions: BcaClassifiedTransaction[] = [];
  for (const transaction of parsed.value.transactions) {
    const dedupeKey = await sha256Hex([
      transaction.rawDate,
      transaction.description,
      String(transaction.amountSen),
      String(transaction.balanceSen)
    ].join('|'));
    transactions.push(classifyTransaction(transaction, context, dedupeKey));
  }

  const payloadRows = transactions
    .filter((transaction): transaction is BcaClassifiedTransaction & { classification: 'auto' | 'manual'; txDate: string; bookMonth: string } => (
      (transaction.classification === 'auto' || transaction.classification === 'manual')
      && transaction.txDate !== null
      && transaction.bookMonth !== null
    ))
    .map((transaction) => ({
      dedupe_key: transaction.dedupeKey,
      tx_date: transaction.txDate,
      amount_sen: transaction.amountSen,
      book_month: transaction.bookMonth,
      classification: transaction.classification,
      match_reason: transaction.matchReason,
      household_id: transaction.householdId,
      months_count: transaction.monthsCount
    }));

  const summary = {
    autoCount: transactions.filter((transaction) => transaction.classification === 'auto').length,
    manualCount: transactions.filter((transaction) => transaction.classification === 'manual').length,
    discardedCount: transactions.filter((transaction) => transaction.classification === 'discarded').length,
    pendingCount: transactions.filter((transaction) => transaction.classification === 'pending').length
  };

  return {
    ok: true,
    value: {
      transactions,
      payload: {
        rows: payloadRows,
        pending_count: summary.pendingCount,
        discarded_count: summary.discardedCount
      },
      summary
    }
  };
}

function classifyTransaction(
  transaction: BcaParsedTransaction,
  context: BcaImportContext,
  dedupeKey: string
): BcaClassifiedTransaction {
  const base = {
    ...transaction,
    householdId: null as number | null,
    householdLabel: null as string | null,
    monthsCount: null as number | null,
    bookMonth: transaction.txDate
      ? bookMonth(transaction.txDate, { billingOpenDay: context.billingOpenDay, bookCutoffDay: context.bookCutoffDay })
      : null,
    senderName: extractSenderName(transaction.description),
    dedupeKey
  };

  if (transaction.txDate === null) {
    return { ...base, classification: 'pending', matchReason: 'pending' };
  }
  if (transaction.direction === 'DB') {
    return { ...base, classification: 'discarded', matchReason: 'debit' };
  }

  const rupiah = Math.floor(transaction.amountSen / 100);
  const lastThreeDigits = rupiah % 1000;
  const householdByCode = context.households.find((household) => household.uniqueCode === lastThreeDigits) ?? null;
  if (householdByCode) {
    const remainderSen = transaction.amountSen - lastThreeDigits * 100;
    const monthsCount = exactMonths(remainderSen, context.monthlyFeeSen);
    if (monthsCount !== null) {
      return {
        ...base,
        classification: 'auto',
        matchReason: 'unique-code',
        householdId: householdByCode.id,
        householdLabel: householdByCode.label,
        monthsCount
      };
    }
    return {
      ...base,
      classification: 'manual',
      matchReason: 'unique-code-remainder',
      householdId: householdByCode.id,
      householdLabel: householdByCode.label
    };
  }

  const roundedSen = Math.floor(transaction.amountSen / 100_000) * 100_000;
  const roundedMonths = exactMonths(roundedSen, context.monthlyFeeSen);
  const noteHousehold = householdFromTransferNote(transaction.description, context.households);
  if (noteHousehold && roundedMonths !== null) {
    return {
      ...base,
      classification: 'auto',
      matchReason: 'transfer-note',
      householdId: noteHousehold.id,
      householdLabel: noteHousehold.label,
      monthsCount: roundedMonths
    };
  }

  const aliasHousehold = householdFromSenderAlias(base.senderName, context);
  if (aliasHousehold && roundedMonths !== null) {
    return {
      ...base,
      classification: 'auto',
      matchReason: 'sender-alias',
      householdId: aliasHousehold.id,
      householdLabel: aliasHousehold.label,
      monthsCount: roundedMonths
    };
  }

  if (roundedMonths !== null) {
    return { ...base, classification: 'manual', matchReason: 'rounded-amount' };
  }
  if (noteHousehold) {
    return {
      ...base,
      classification: 'manual',
      matchReason: 'transfer-note',
      householdId: noteHousehold.id,
      householdLabel: noteHousehold.label
    };
  }
  if (aliasHousehold) {
    return {
      ...base,
      classification: 'manual',
      matchReason: 'sender-alias',
      householdId: aliasHousehold.id,
      householdLabel: aliasHousehold.label
    };
  }
  return { ...base, classification: 'discarded', matchReason: 'other-credit' };
}

function exactMonths(amountSen: number, monthlyFeeSen: number): number | null {
  if (amountSen <= 0 || amountSen % monthlyFeeSen !== 0) {
    return null;
  }
  const months = amountSen / monthlyFeeSen;
  return months >= 1 && months <= 12 ? months : null;
}

function householdFromTransferNote(description: string, households: readonly BcaImportHousehold[]): BcaImportHousehold | null {
  const match = /(?:^|[^A-Z])IURAN\s+(\d{1,2}[A-I]?)(?:\s|,|$)/i.exec(description);
  if (!match) {
    return null;
  }
  const label = match[1].toUpperCase();
  return households.find((household) => household.label.toUpperCase() === label) ?? null;
}

function householdFromSenderAlias(senderName: string | null, context: BcaImportContext): BcaImportHousehold | null {
  if (!senderName) {
    return null;
  }
  const normalized = normalizeSenderName(senderName);
  const alias = context.senderAliases.find((row) => normalizeSenderName(row.senderName) === normalized);
  if (!alias) {
    return null;
  }
  return context.households.find((household) => household.id === alias.householdId) ?? null;
}

export function extractSenderName(description: string): string | null {
  const switching = /(?:TRF TRANSFER|TRANSFER)\s+(.+)$/i.exec(description.trim());
  if (switching) {
    const withoutHouseNote = switching[1].replace(/^IURAN\s+\d{1,2}[A-I]?\s*,?\s*/i, '');
    const candidate = normalizeSenderName(withoutHouseNote.replace(/,/g, ' '));
    return /^[A-Z][A-Z .'-]{2,}$/.test(candidate) ? candidate : null;
  }
  const trailing = /\s{2,}([A-Z][A-Z .'-]{2,})$/i.exec(description.trim());
  if (!trailing) {
    return null;
  }
  return normalizeSenderName(trailing[1]);
}

export function normalizeSenderName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
