import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

function wrapperSource(): string {
  return readFileSync(new URL('../../../scripts/reset-passphrase.sh', import.meta.url), 'utf8');
}

function order(source: string, needles: string[]): void {
  let previous = -1;
  for (const needle of needles) {
    const position = source.indexOf(needle);
    expect(position, needle).toBeGreaterThan(previous);
    previous = position;
  }
}

describe('scripts/reset-passphrase.sh', () => {
  it('memvalidasi argumen username/recovery dan stdin non-TTY sebelum meminta RESET, dan RESET diminta sebelum backup', () => {
    const source = wrapperSource();
    order(source, [
      'while [ "$#" -gt 0 ]; do',
      '--recover-bendahara',
      'Username tidak valid',
      'KASRT_RESET_PASSPHRASE',
      '[ ! -t 0 ]',
      'Ketik RESET untuk melanjutkan:',
      'scripts/backup.sh'
    ]);
  });

  it('memakai backup default di luar repo, memvalidasi nama volume, dan hanya menghentikan app untuk kasrt-data', () => {
    const source = wrapperSource();
    expect(source).toContain('BACKUP_DIR=${BACKUP_DIR:-$HOME/kasrt-backups}');
    expect(source).toContain('Nama volume tidak valid');
    expect(source).toContain('[ "$VOLUME_NAME" = \'kasrt-data\' ]');
    expect(source).not.toContain('eval ');
    order(source, [
      'restart_app()',
      'trap restart_app EXIT',
      'docker compose -f "$compose_file" stop app'
    ]);
  });

  it('menjalankan helper sekali-jalan tanpa dependency pada volume target eksplisit', () => {
    const source = wrapperSource();
    expect(source).toContain('run --rm --no-deps');
    expect(source).toContain('-v "$VOLUME_NAME:/data"');
    expect(source).toContain('node dist/server/cli/reset-passphrase.js $helper_args');
    expect(source).toContain('helper_args="--username $username --recover-bendahara"');
  });
});
