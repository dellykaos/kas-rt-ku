export type Settings = {
  billing_open_day: number;
  due_day: number;
  book_cutoff_day: number;
  monthly_fee_sen: number;
  bca_account_no: string;
  bca_account_name: string;
  treasurer_name: string;
  deputy_name: string;
  wa_reminder_template: string;
};

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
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
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Permintaan gagal.';
    throw new ApiError(response.status, message);
  }
  return body as T;
}
