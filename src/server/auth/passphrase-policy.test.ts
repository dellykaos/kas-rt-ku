import { describe, expect, it } from 'vitest';
import { validatePassphrase } from './passphrase-policy.js';

describe('validatePassphrase', () => {
  it('menolak 7 karakter dengan pesan server dan menerima 8 karakter', () => {
    expect(validatePassphrase('abcdefg')).toBe('Passphrase minimal 8 karakter.');
    expect(validatePassphrase('abcdefgh')).toBeNull();
  });
});
