import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

function cliSource(): string {
  return readFileSync(new URL('./reset-passphrase.ts', import.meta.url), 'utf8');
}

describe('prompt reset passphrase', () => {
  it('mematikan echo TTY sebelum prompt pertama ditulis', () => {
    const source = cliSource();
    const rawMode = source.indexOf('input.setRawMode(true);');
    const promptWrite = source.indexOf('process.stderr.write(prompt);');
    expect(rawMode).toBeGreaterThanOrEqual(0);
    expect(promptWrite).toBeGreaterThan(rawMode);
  });
});
