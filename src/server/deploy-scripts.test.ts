import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const shellScripts = [
  'deploy.sh',
  'scripts/migrate-production-db.sh',
  'scripts/configure-caddy-vps.sh'
];

describe('script deployment VPS', () => {
  it.each(shellScripts)('%s valid secara bash -n', (script) => {
    execFileSync('bash', ['-n', join(root, script)]);
  });

  it('deploy mengunci SHA QA, tidak publish port, dan tidak prune global', () => {
    const source = readFileSync(join(root, 'deploy.sh'), 'utf8');
    expect(source).toContain('APP_REF=${APP_REF:-31a8ad512ad049a1939c0571c315169771158648}');
    expect(source).toContain('--platform linux/amd64');
    expect(source).toContain('--restart unless-stopped');
    expect(source).toContain('TRUST_PROXY_IPS=%s');
    expect(source).not.toContain('docker image prune');
    expect(source).not.toMatch(/docker run[^\n]*\s-p\s/);
    expect(source).not.toMatch(/docker run[^\n]*--publish/);
  });

  it('migrasi menolak target non-kosong, menjaga backup di luar repo, dan memverifikasi remote sebelum start', () => {
    const source = readFileSync(join(root, 'scripts/migrate-production-db.sh'), 'utf8');
    expect(source).toContain('CONFIRM_PRODUCTION_MIGRATION');
    expect(source).toContain('assert_backup_outside_repo');
    expect(source).toContain('VACUUM');
    expect(source).toContain('Volume remote $REMOTE_VOLUME tidak kosong; migrasi ditolak');
    expect(source).toContain('remote_verification_json');
    expect(source).toContain('chown 1000:1000 /data /data/kas-rt.db');
    expect(source.indexOf('Memeriksa volume remote kosong')).toBeLessThan(source.indexOf('Menghentikan container lokal'));
    expect(source).toContain('tidak menjalankan aplikasi VPS');
    expect(source).not.toContain('find /data -mindepth 1 -delete');
  });

  it('konfigurasi Caddy divalidasi dan punya rollback backup', () => {
    const source = readFileSync(join(root, 'scripts/configure-caddy-vps.sh'), 'utf8');
    expect(source).toContain('CONFIRM_CADDY_GO_LIVE');
    expect(source).toContain('caddy validate --config /etc/caddy/Caddyfile');
    expect(source).toContain('caddy reload --config /etc/caddy/Caddyfile');
    expect(source).toContain('kasrt-backup-');
    expect(source).toContain('reverse_proxy $CONTAINER_NAME:3000');
  });
});

describe('sqlite-consistency', () => {
  it('membuat snapshot VACUUM dan fingerprint berisi integrity plus hitung tabel', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'kasrt-sqlite-consistency-'));
    try {
      const sourcePath = join(tempDir, 'source.db');
      const snapshotPath = join(tempDir, 'snapshot.db');
      const db = new Database(sourcePath);
      db.exec('CREATE TABLE z_test (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
      db.prepare('INSERT INTO z_test (value) VALUES (?)').run('fiktif');
      db.prepare('INSERT INTO z_test (value) VALUES (?)').run('fiktif-2');
      db.close();

      execFileSync(process.execPath, [join(root, 'scripts/sqlite-consistency.mjs'), 'vacuum', sourcePath, snapshotPath]);
      const output = execFileSync(process.execPath, [join(root, 'scripts/sqlite-consistency.mjs'), 'verify', snapshotPath], { encoding: 'utf8' });
      const result = JSON.parse(output) as {
        integrity: string;
        dbFileSha256: string;
        tableCount: number;
        tables: Array<{ name: string; count: number }>;
      };

      expect(result.integrity).toBe('ok');
      expect(result.dbFileSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(result.tables).toContainEqual({ name: 'z_test', count: 2 });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
