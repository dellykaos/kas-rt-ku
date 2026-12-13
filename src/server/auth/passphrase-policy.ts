export function validatePassphrase(passphrase: string): string | null {
  if (passphrase.length < 8) {
    return 'Passphrase minimal 8 karakter.';
  }
  return null;
}
