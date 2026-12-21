export type UserRole = 'bendahara' | 'rt' | 'viewer';
export type RouteAccess = 'public' | 'all-authenticated' | 'bendahara-rt' | 'bendahara';

export type RoutePolicy = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  access: RouteAccess;
};

const B = 'bendahara' as const;
const BR = 'bendahara-rt' as const;
const ALL = 'all-authenticated' as const;
const PUBLIC = 'public' as const;

export const routePolicies: readonly RoutePolicy[] = [
  { method: 'GET', path: '/auth/setup', access: PUBLIC },
  { method: 'POST', path: '/auth/setup', access: PUBLIC },
  { method: 'POST', path: '/auth/login', access: PUBLIC },
  { method: 'GET', path: '/auth/session', access: ALL },
  { method: 'POST', path: '/auth/logout', access: ALL },
  { method: 'POST', path: '/auth/change-passphrase', access: ALL },

  { method: 'GET', path: '/summary/dues', access: ALL },
  { method: 'GET', path: '/summary/cash', access: ALL },
  { method: 'GET', path: '/reports/monthly', access: ALL },
  { method: 'GET', path: '/reports/monthly.csv', access: ALL },
  { method: 'GET', path: '/reports/historical', access: ALL },

  { method: 'GET', path: '/households', access: BR },
  { method: 'GET', path: '/households/:id/history', access: BR },
  { method: 'GET', path: '/households/:id/status-at', access: BR },
  { method: 'GET', path: '/arrears', access: BR },
  { method: 'GET', path: '/reminders', access: BR },
  { method: 'GET', path: '/payments', access: BR },
  { method: 'GET', path: '/cash-transactions', access: BR },
  { method: 'GET', path: '/cash-transactions/:id/receipt', access: BR },
  { method: 'GET', path: '/settings', access: BR },
  { method: 'GET', path: '/settings/report-logo/:side', access: ALL },
  { method: 'GET', path: '/accounts', access: BR },
  { method: 'GET', path: '/cash-opening', access: BR },
  { method: 'GET', path: '/cash-book', access: BR },
  { method: 'GET', path: '/expense-categories', access: BR },

  { method: 'PUT', path: '/settings', access: B },
  { method: 'PUT', path: '/settings/report-logo/:side', access: B },
  { method: 'DELETE', path: '/settings/report-logo/:side', access: B },
  { method: 'POST', path: '/households', access: B },
  { method: 'PUT', path: '/households/:id', access: B },
  { method: 'DELETE', path: '/households/:id', access: B },
  { method: 'POST', path: '/households/:id/status-changes', access: B },
  { method: 'POST', path: '/households/:id/reminders', access: B },
  { method: 'POST', path: '/households/import', access: B },
  { method: 'PUT', path: '/accounts/:id', access: B },
  { method: 'POST', path: '/cash-opening/confirm', access: B },
  { method: 'POST', path: '/expense-categories', access: B },
  { method: 'POST', path: '/cash-transactions', access: B },
  { method: 'POST', path: '/cash-transactions/:id/reverse', access: B },
  { method: 'POST', path: '/cash-transactions/:id/receipt', access: B },
  { method: 'POST', path: '/payments/preview', access: B },
  { method: 'POST', path: '/payments', access: B },
  { method: 'POST', path: '/payments/:id/reversal', access: B },
  { method: 'GET', path: '/sender-aliases', access: B },
  { method: 'GET', path: '/bank-transactions/manual', access: B },
  { method: 'POST', path: '/bank-imports', access: B },
  { method: 'POST', path: '/bank-transactions/:id/confirm', access: B },
  { method: 'POST', path: '/bank-transactions/:id/not-iuran', access: B },

  { method: 'GET', path: '/users', access: B },
  { method: 'POST', path: '/users', access: B },
  { method: 'PATCH', path: '/users/:id', access: B },
  { method: 'POST', path: '/users/:id/reset-passphrase', access: B }
];

export function normalizedApiPath(path: string): string {
  if (path === '/api') {
    return '/';
  }
  return path.startsWith('/api/') ? path.slice(4) : path;
}

export function policyFor(methodValue: string, pathValue: string): RoutePolicy | null {
  const method = methodValue.toUpperCase() === 'HEAD' ? 'GET' : methodValue.toUpperCase();
  const path = normalizedApiPath(pathValue);
  return routePolicies.find((policy) => policy.method === method && pathMatches(policy.path, path)) ?? null;
}

export function policyCoversRoute(policy: RoutePolicy, methodValue: string, pathValue: string): boolean {
  return policy.method === methodValue.toUpperCase() && pathMatches(policy.path, normalizedApiPath(pathValue));
}

export function accessAllowsRole(access: RouteAccess, role: UserRole): boolean {
  if (access === 'public' || access === 'all-authenticated') {
    return true;
  }
  if (access === 'bendahara-rt') {
    return role === 'bendahara' || role === 'rt';
  }
  return role === 'bendahara';
}

export function pathMatches(pattern: string, path: string): boolean {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);
  if (patternParts.length !== pathParts.length) {
    return false;
  }
  return patternParts.every((part, index) => part.startsWith(':') || part === pathParts[index]);
}

export function duplicatePolicyKeys(): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const policy of routePolicies) {
    const key = `${policy.method} ${policy.path}`;
    if (seen.has(key)) {
      duplicates.add(key);
    }
    seen.add(key);
  }
  return [...duplicates];
}
