import { describe, expect, it } from 'vitest';
import {
  emptyPaymentForm,
  logReceiptThenOpen,
  paymentPayloadFromForm,
  receiptDraftForPayment,
  type ReceiptTab
} from './payment-form';

describe('payment form', () => {
  it('mengubah input form valid menjadi payload API', () => {
    expect(paymentPayloadFromForm({
      household_id: '7',
      paid_on: '2026-12-01',
      months_count: '3',
      method: 'transfer',
      account_id: 'bca'
    })).toEqual({
      ok: true,
      payload: {
        household_id: 7,
        paid_on: '2026-12-01',
        months_count: 3,
        method: 'transfer',
        account_id: 'bca'
      }
    });
  });

  it('menolak jumlah bulan di luar 1 sampai 12 sebelum menyentuh API', () => {
    expect(paymentPayloadFromForm({
      household_id: '7',
      paid_on: '2026-12-01',
      months_count: '13',
      method: 'transfer',
      account_id: 'bca'
    })).toEqual({ ok: false, error: 'Jumlah bulan harus berupa integer 1 sampai 12.' });
  });

  it('menolak rumah atau akun yang belum dipilih', () => {
    expect(paymentPayloadFromForm({
      ...emptyPaymentForm('2026-12-01'),
      method: 'cash'
    })).toEqual({ ok: false, error: 'Rumah dan akun pembayaran wajib dipilih.' });
  });
});

function paymentForReceipt(overrides: Record<string, unknown> = {}) {
  return {
    household_id: 7,
    head_name: 'Kepala Fiktif 7',
    wa_phone: '0812-3456 7890',
    amount_sen: 40_000_000,
    entry_kind: 'normal' as const,
    reversed_by_payment_id: null,
    allocations: [
      { bill_month: '2026-11', amount_sen: 20_000_000, is_opening_arrears: false },
      { bill_month: '2026-10', amount_sen: 20_000_000, is_opening_arrears: false }
    ],
    ...overrides
  };
}

function fakeReceiptTab(events: string[]): ReceiptTab {
  const location = {
    value: '',
    get href() {
      return this.value;
    },
    set href(next: string) {
      this.value = next;
      events.push(`url:${next}`);
    }
  };
  return {
    location,
    opener: {},
    focus: () => events.push('focus')
  };
}

describe('bukti bayar WA', () => {
  it('menyusun pesan dari nama, bulan alokasi urut, dan nominal serta menormalkan URL WA', () => {
    const draft = receiptDraftForPayment(paymentForReceipt());

    expect(draft).not.toBeNull();
    expect(draft?.household_id).toBe(7);
    expect(draft?.message).toContain('Kepala Fiktif 7');
    expect(draft?.message).toContain('Oktober 2026, November 2026');
    expect(draft?.message).toContain('Rp400.000');
    expect(draft?.message).not.toContain('rekening');
    expect(draft?.wa_url.startsWith('https://wa.me/6281234567890?text=')).toBe(true);
    expect(decodeURIComponent(draft?.wa_url ?? '')).toContain('Oktober 2026, November 2026');
  });

  it('hanya tersedia untuk entri normal aktif dengan nomor WA valid', () => {
    expect(receiptDraftForPayment(paymentForReceipt({ entry_kind: 'reversal' as const }))).toBeNull();
    expect(receiptDraftForPayment(paymentForReceipt({ reversed_by_payment_id: 99 }))).toBeNull();
    expect(receiptDraftForPayment(paymentForReceipt({ wa_phone: null }))).toBeNull();
    expect(receiptDraftForPayment(paymentForReceipt({ wa_phone: '0812' }))).toBeNull();
  });

  it('mereservasi tab kosong sinkron, mencatat log bukti, baru mengisi URL WA', async () => {
    const events: string[] = [];
    const tab = fakeReceiptTab(events);
    const payment = paymentForReceipt();

    const result = await logReceiptThenOpen(payment, {
      openBlank: () => {
        events.push('blank');
        return tab;
      },
      openUrl: () => {
        events.push('open-url-fallback');
        return null;
      },
      logReceipt: async (draft) => {
        events.push(`log:${draft.household_id}:${draft.message.includes('Rp400.000')}`);
      }
    });

    expect(result).toMatchObject({ status: 'opened', logFailed: false, popupBlocked: false, popupUncertain: false });
    expect(tab.opener).toBeNull();
    expect(events[0]).toBe('blank');
    expect(events.indexOf('log:7:true')).toBeGreaterThan(events.indexOf('blank'));
    expect(events.findIndex((event) => event.startsWith('url:https://wa.me/'))).toBeGreaterThan(events.indexOf('log:7:true'));
    expect(events).not.toContain('open-url-fallback');
  });

  it('tetap membuka WA dengan status log gagal bila pencatatan bukti gagal', async () => {
    const events: string[] = [];
    const tab = fakeReceiptTab(events);

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => tab,
      openUrl: () => null,
      logReceipt: async () => {
        events.push('log');
        throw new Error('server fiktif gagal');
      }
    });

    expect(result).toMatchObject({ status: 'opened', logFailed: true, popupBlocked: false, popupUncertain: false });
    expect(events.findIndex((event) => event.startsWith('url:https://wa.me/'))).toBeGreaterThan(events.indexOf('log'));
  });

  it('menganggap tab reservasi yang ditutup selama log sebagai gagal dibuka tanpa menulis URL', async () => {
    const events: string[] = [];
    const tab = fakeReceiptTab(events) as ReceiptTab & { closed?: boolean };

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank');
        return tab;
      },
      openUrl: () => {
        events.push('open-url-fallback');
        return null;
      },
      logReceipt: async () => {
        events.push('log');
        tab.closed = true;
      }
    });

    expect(result).toMatchObject({ status: 'blocked', popupBlocked: true, popupUncertain: false });
    expect(events).toEqual(['blank', 'log']);
    expect(events.some((event) => event.startsWith('url:https://wa.me/'))).toBe(false);
  });

  it('menangani kegagalan navigasi pada tab reservasi sebagai gagal dibuka', async () => {
    const events: string[] = [];
    const throwingTab: ReceiptTab = {
      location: {
        get href() {
          return '';
        },
        set href(_next: string) {
          events.push('navigation-failed');
          throw new Error('tab fiktif tidak dapat dinavigasikan');
        }
      },
      focus: () => events.push('focus')
    };

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => throwingTab,
      openUrl: () => null,
      logReceipt: async () => {
        events.push('log');
      }
    });

    expect(result).toMatchObject({ status: 'blocked', popupBlocked: true, popupUncertain: false });
    expect(events.indexOf('navigation-failed')).toBeGreaterThan(events.indexOf('log'));
  });

  it('melaporkan fallback null sebagai uncertain hanya setelah log dicoba', async () => {
    const events: string[] = [];

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: () => {
        events.push('fallback-null');
        return null;
      },
      logReceipt: async () => {
        events.push('log');
      }
    });

    expect(result).toMatchObject({ status: 'uncertain', popupBlocked: false, popupUncertain: true, logFailed: false });
    expect(events).toEqual(['blank-null', 'log', 'fallback-null']);
  });

  it('melaporkan fallback null dengan log gagal sebagai uncertain tanpa kegagalan pasti', async () => {
    const events: string[] = [];

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: () => {
        events.push('fallback-null');
        return null;
      },
      logReceipt: async () => {
        events.push('log-failed');
        throw new Error('server fiktif gagal');
      }
    });

    expect(result).toMatchObject({ status: 'uncertain', popupBlocked: false, popupUncertain: true, logFailed: true });
    expect(events).toEqual(['blank-null', 'log-failed', 'fallback-null']);
  });

  it('melaporkan fallback yang mengembalikan tab tertutup sebagai blocked', async () => {
    const events: string[] = [];
    const closedFallbackTab = { ...fakeReceiptTab(events), closed: true };

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: () => {
        events.push('fallback-closed');
        return closedFallbackTab;
      },
      logReceipt: async () => {
        events.push('log');
      }
    });

    expect(result).toMatchObject({ status: 'blocked', popupBlocked: true, popupUncertain: false, logFailed: false });
    expect(events).toEqual(['blank-null', 'log', 'fallback-closed']);
  });

  it('melaporkan fallback yang focus-nya melempar error sebagai blocked', async () => {
    const events: string[] = [];
    const throwingFocusTab: ReceiptTab = {
      location: { href: '' },
      focus: () => {
        events.push('focus-failed');
        throw new Error('focus fiktif gagal');
      }
    };

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: () => {
        events.push('fallback-focus-throws');
        return throwingFocusTab;
      },
      logReceipt: async () => {
        events.push('log');
      }
    });

    expect(result).toMatchObject({ status: 'blocked', popupBlocked: true, popupUncertain: false, logFailed: false });
    expect(events).toEqual(['blank-null', 'log', 'fallback-focus-throws', 'focus-failed']);
  });

  it('melaporkan fallback yang mengembalikan tab terbuka sebagai opened', async () => {
    const events: string[] = [];
    const fallbackTab = fakeReceiptTab(events);

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank-null');
        return null;
      },
      openUrl: (url) => {
        events.push(`fallback:${url.startsWith('https://wa.me/')}`);
        return fallbackTab;
      },
      logReceipt: async () => {
        events.push('log');
      }
    });

    expect(result).toMatchObject({ status: 'opened', popupBlocked: false, popupUncertain: false, logFailed: false });
    expect(events).toEqual(['blank-null', 'log', 'fallback:true', 'focus']);
  });

  it('mempertahankan blocked dengan log gagal bila tab reservasi ditutup selama log', async () => {
    const events: string[] = [];
    const tab = fakeReceiptTab(events) as ReceiptTab & { closed?: boolean };

    const result = await logReceiptThenOpen(paymentForReceipt(), {
      openBlank: () => {
        events.push('blank');
        return tab;
      },
      openUrl: () => {
        events.push('open-url-fallback');
        return null;
      },
      logReceipt: async () => {
        events.push('log-failed');
        tab.closed = true;
        throw new Error('server fiktif gagal');
      }
    });

    expect(result).toMatchObject({ status: 'blocked', popupBlocked: true, popupUncertain: false, logFailed: true });
    expect(events).toEqual(['blank', 'log-failed']);
    expect(events.some((event) => event.startsWith('url:https://wa.me/'))).toBe(false);
  });

  it('tidak mencatat atau membuka tab untuk pembayaran tanpa WA valid', async () => {
    const events: string[] = [];

    const result = await logReceiptThenOpen(paymentForReceipt({ wa_phone: null }), {
      openBlank: () => {
        events.push('blank');
        return null;
      },
      openUrl: () => {
        events.push('open-url');
        return null;
      },
      logReceipt: async () => {
        events.push('log');
      }
    });

    expect(result.status).toBe('unavailable');
    expect(events).toEqual([]);
  });
});
