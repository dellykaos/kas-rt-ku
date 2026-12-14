import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = realpathSync(fileURLToPath(new URL('../../..', import.meta.url)));
const helperPath = join(repoRoot, 'scripts/backup-common.sh');
const cleanupPaths: string[] = [];

type ResolverResult = {
  status: number;
  stdout: string;
  stderr: string;
};

async function tempRoot(): Promise<string> {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'kasrt-backup-paths-')));
  cleanupPaths.push(root);
  return root;
}

afterEach(async () => {
  while (cleanupPaths.length > 0) {
    const path = cleanupPaths.pop();
    if (path) {
      await rm(path, { recursive: true, force: true });
    }
  }
});

function runResolver(input: string, cwd: string): ResolverResult {
  const result = spawnSync('sh', ['-c', '. "$1"; resolve_physical_path "$2"', 'sh', helperPath, input], {
    cwd,
    encoding: 'utf8'
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout,
    stderr: result.stderr
  };
}

function outputPath(stdout: string): string {
  return stdout.endsWith('\n') ? stdout.slice(0, -1) : stdout;
}

describe('scripts/backup-common.sh resolver path fisik', () => {
  it('dimuat tanpa output atau efek samping yang terlihat', async () => {
    const root = await tempRoot();
    const result = spawnSync('sh', ['-c', '. "$1"', 'sh', helperPath], {
      cwd: root,
      encoding: 'utf8'
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
  });

  it('resolve titik di repo ke path fisik repo', () => {
    const result = runResolver('.', repoRoot);

    expect(result.status).toBe(0);
    expect(outputPath(result.stdout)).toBe(repoRoot);
  });

  it('mengikuti symlink sebelum memproses komponen ..', async () => {
    const root = await tempRoot();
    const linkToScripts = join(root, 'link dengan spasi$ke-scripts');
    await symlink(join(repoRoot, 'scripts'), linkToScripts, 'dir');

    const result = runResolver(`${linkToScripts}/../suffix-belum-ada`, root);

    expect(result.status).toBe(0);
    expect(outputPath(result.stdout)).toBe(join(repoRoot, 'suffix-belum-ada'));
  });

  it('menerima sibling berprefiks sama lewat komponen .. tanpa menganggapnya turunan repo', async () => {
    const root = await tempRoot();
    const siblingName = `${basename(repoRoot)}-backups`;
    const input = `${repoRoot}/../${siblingName}/child belum ada`;

    const result = runResolver(input, root);

    expect(result.status).toBe(0);
    expect(outputPath(result.stdout)).toBe(join(dirname(repoRoot), siblingName, 'child belum ada'));
  });

  it('menyimpan suffix yang belum ada tanpa membuatnya', async () => {
    const root = await tempRoot();
    const input = join(root, 'missing', 'child');

    const result = runResolver(input, root);

    expect(result.status).toBe(0);
    expect(outputPath(result.stdout)).toBe(join(root, 'missing', 'child'));
  });

  it('menolak dangling symlink dan komponen existing yang bukan direktori', async () => {
    const root = await tempRoot();
    const dangling = join(root, 'dangling');
    await symlink(join(root, 'tidak-ada'), dangling, 'dir');
    const fileComponent = join(root, 'file.txt');
    await writeFile(fileComponent, 'fiktif');

    expect(runResolver(dangling, root).status).not.toBe(0);
    expect(runResolver(join(fileComponent, 'child'), root).status).not.toBe(0);
  });

  it('menolak traversal .. setelah suffix belum ada karena lokasi fisik tidak pasti', async () => {
    const root = await tempRoot();

    const result = runResolver(`${root}/missing/../child`, root);

    expect(result.status).not.toBe(0);
  });
});
