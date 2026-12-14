import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = realpathSync(fileURLToPath(new URL('../../..', import.meta.url)));
const backupScriptPath = join(repoRoot, 'scripts/backup.sh');
const restoreScriptPath = join(repoRoot, 'scripts/restore.sh');

const mockDockerScript = `#!/bin/sh
log=\${MOCK_DOCKER_LOG:-/dev/null}
line=$(printf '%s ' "$@" | tr '\\n' ' ')
printf '%s\\n' "$line" >> "$log" 2>/dev/null || true

if [ "$1" = 'volume' ] && [ "$2" = 'inspect' ]; then
  count_file=\${MOCK_DOCKER_INSPECT_COUNT_FILE:-/dev/null}
  count=0
  if [ -f "$count_file" ]; then
    count=$(cat "$count_file" 2>/dev/null || printf '0')
  fi
  count=$((count + 1))
  printf '%s' "$count" > "$count_file" 2>/dev/null || true
  if [ "\${MOCK_VOLUME_FAIL_ON_SECOND_INSPECT:-0}" = '1' ] && [ "$count" -eq 2 ]; then
    exit 1
  fi
  case ,\${MOCK_EXISTING_VOLUMES-}, in
    *",$3",*) exit 0 ;;
  esac
  exit 1
fi

if [ "$1" = 'compose' ]; then
  subcommand=
  for arg in "$@"; do
    case $arg in
      ps|stop|start|pause|unpause|run) subcommand=$arg ;;
    esac
  done
  case $subcommand in
    ps)
      if [ "\${MOCK_APP_RUNNING:-0}" = '1' ]; then
        echo app
      fi
      exit 0
      ;;
    stop)
      if [ "\${MOCK_STOP_FAIL:-0}" = '1' ]; then
        exit 31
      fi
      exit 0
      ;;
    start)
      if [ "\${MOCK_START_FAIL:-0}" = '1' ]; then
        exit 32
      fi
      exit 0
      ;;
    pause|unpause)
      exit 0
      ;;
    run)
      exit "\${MOCK_HELPER_STATUS:-0}"
      ;;
  esac
  exit 0
fi

if [ "$1" = 'run' ]; then
  backup_host=
  archive_path=
  previous=
  for arg in "$@"; do
    if [ "$previous" = '-v' ]; then
      case $arg in
        *:/backup) backup_host=\${arg%:/backup} ;;
      esac
    fi
    case $arg in
      /backup/*) archive_path=$arg ;;
    esac
    previous=$arg
  done
  if [ "\${MOCK_TAR_FAIL:-0}" = '1' ]; then
    exit 40
  fi
  if [ "\${MOCK_CHMOD_FAIL:-0}" = '1' ]; then
    exit 41
  fi
  if [ -n "$backup_host" ] && [ -n "$archive_path" ]; then
    if [ ! -d "$backup_host" ]; then
      exit 42
    fi
    archive_name=\${archive_path#/backup/}
    printf 'mock backup\\n' > "$backup_host/$archive_name" || exit 43
    chmod 600 "$backup_host/$archive_name" || exit 44
  fi
  exit "\${MOCK_RUN_STATUS:-0}"
fi

exit 0
`;

type Harness = {
  root: string;
  mockBin: string;
  home: string;
  dockerLog: string;
  inspectCountFile: string;
};

type RunResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

const cleanupPaths: string[] = [];

async function createHarness(): Promise<Harness> {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'kasrt-backup-restore-')));
  cleanupPaths.push(root);
  const mockBin = join(root, 'mock-bin');
  const home = join(root, 'home');
  await mkdir(mockBin, { recursive: true });
  await mkdir(home, { recursive: true });
  const dockerPath = join(mockBin, 'docker');
  await writeFile(dockerPath, mockDockerScript, { mode: 0o755 });
  await chmod(dockerPath, 0o755);
  const dockerLog = join(root, 'docker.log');
  await writeFile(dockerLog, '');
  const inspectCountFile = join(root, 'inspect-count');
  return { root, mockBin, home, dockerLog, inspectCountFile };
}

afterEach(async () => {
  while (cleanupPaths.length > 0) {
    const path = cleanupPaths.pop();
    if (path) {
      await rm(path, { recursive: true, force: true });
    }
  }
});

function baseEnv(harness: Harness, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: `${harness.mockBin}:${process.env.PATH ?? ''}`,
    HOME: harness.home,
    MOCK_DOCKER_LOG: harness.dockerLog,
    MOCK_DOCKER_INSPECT_COUNT_FILE: harness.inspectCountFile,
    MOCK_EXISTING_VOLUMES: 'kasrt-qa-a,kasrt-qa-b',
    VOLUME_NAME: 'kasrt-qa-a',
    ...overrides
  };
}

function runScript(harness: Harness, scriptPath: string, args: string[], options: {
  cwd: string;
  env?: Record<string, string>;
  input?: string;
}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(scriptPath, args, {
      cwd: options.cwd,
      env: baseEnv(harness, options.env),
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`script test timeout. stdout: ${stdout}; stderr: ${stderr}`));
    }, 10000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, stdout, stderr });
    });
    if (options.input !== undefined) {
      child.stdin.write(options.input);
    }
    child.stdin.end();
  });
}

async function readDockerLog(harness: Harness): Promise<string[]> {
  const content = await readFile(harness.dockerLog, 'utf8');
  return content.split('\n').filter((line) => line.length > 0);
}

async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

async function tarGzFiles(path: string): Promise<string[]> {
  try {
    return (await readdir(path)).filter((name) => name.endsWith('.tar.gz'));
  } catch {
    return [];
  }
}

function order(source: string, needles: string[]): void {
  let previous = -1;
  for (const needle of needles) {
    const position = source.indexOf(needle);
    expect(position, needle).toBeGreaterThan(previous);
    previous = position;
  }
}

async function expectBackupRejected(harness: Harness, backupDir: string): Promise<RunResult> {
  const result = await runScript(harness, backupScriptPath, [], {
    cwd: repoRoot,
    env: { BACKUP_DIR: backupDir }
  });
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain('Direktori backup harus berada di luar repo.');
  expect(await readDockerLog(harness)).toEqual([]);
  return result;
}

describe('perilaku scripts/backup.sh', () => {
  it('T1/T2: default memakai HOME/kasrt-backups independen dari cwd, mode direktori 700 dan arsip 600', async () => {
    const harness = await createHarness();
    const beforeRepoEntries = await readdir(repoRoot);
    const backupHome = join(harness.home, 'kasrt-backups');

    const fromRepo = await runScript(harness, backupScriptPath, [], { cwd: repoRoot });
    expect(fromRepo.exitCode).toBe(0);
    expect(fromRepo.stderr).toBe('');
    let archives = await tarGzFiles(backupHome);
    expect(archives).toHaveLength(1);
    const firstArchive = join(backupHome, archives[0]);
    expect(fromRepo.stdout).toContain(`Backup dibuat: ${firstArchive}`);
    expect(await modeOf(firstArchive)).toBe(0o600);
    expect(await modeOf(backupHome)).toBe(0o700);
    const afterRepoEntries = await readdir(repoRoot);
    expect(afterRepoEntries.filter((name) => !beforeRepoEntries.includes(name) && name.endsWith('.tar.gz'))).toEqual([]);

    const outsideCwd = join(harness.root, 'cwd luar');
    await mkdir(outsideCwd);
    const fromOutside = await runScript(harness, backupScriptPath, [], { cwd: outsideCwd });
    expect(fromOutside.exitCode).toBe(0);
    archives = await tarGzFiles(backupHome);
    expect(archives).toHaveLength(2);
    expect(await tarGzFiles(outsideCwd)).toEqual([]);
  });

  it('T3-T5: lokasi output di dalam repo relatif, absolut, dan yang belum ada ditolak sebelum Docker/mkdir', async () => {
    for (const backupDir of ['.', 'backups', join(repoRoot, 'backups', 'baru')]) {
      const harness = await createHarness();
      await expectBackupRejected(harness, backupDir);
    }
    await expect(stat(join(repoRoot, 'backups', 'baru'))).rejects.toThrow();
  });

  it('T6: symlink ke repo ditolak sebagai lokasi output', async () => {
    const harness = await createHarness();
    const linkToRepo = join(harness.root, 'link-ke-repo');
    await symlink(repoRoot, linkToRepo, 'dir');

    await expectBackupRejected(harness, linkToRepo);
  });

  it('T7: sibling yang berprefiks nama repo diterima walaupun ditulis lewat ..', async () => {
    const harness = await createHarness();
    const siblingName = `${basename(repoRoot)}-backups-test-${process.pid}`;
    const siblingPath = join(dirname(repoRoot), siblingName);
    cleanupPaths.push(siblingPath);
    const input = `${repoRoot}/../${siblingName}`;

    const result = await runScript(harness, backupScriptPath, [], {
      cwd: repoRoot,
      env: { BACKUP_DIR: input }
    });

    expect(result.exitCode).toBe(0);
    expect((await tarGzFiles(siblingPath)).length).toBe(1);
    expect(await modeOf(siblingPath)).toBe(0o700);
  });

  it('T8: volume yang tidak ada ditolak sebelum mkdir, pause, atau arsip', async () => {
    const harness = await createHarness();

    const result = await runScript(harness, backupScriptPath, [], {
      cwd: repoRoot,
      env: {
        VOLUME_NAME: 'kasrt-qa-typo',
        MOCK_EXISTING_VOLUMES: '',
        MOCK_APP_RUNNING: '1'
      }
    });

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Volume kasrt-qa-typo tidak ditemukan atau Docker tidak tersedia. Periksa VOLUME_NAME.');
    const lines = await readDockerLog(harness);
    expect(lines).toEqual(['volume inspect kasrt-qa-typo ']);
    expect(await tarGzFiles(join(harness.home, 'kasrt-backups'))).toEqual([]);
  });

  it('T11: direktori existing 755 hanya memperingatkan; backup jalan dan arsip tetap 600', async () => {
    const harness = await createHarness();
    const backupDir = join(harness.root, 'backup-terbuka');
    await mkdir(backupDir, { mode: 0o755 });
    await chmod(backupDir, 0o755);

    const result = await runScript(harness, backupScriptPath, [], {
      cwd: repoRoot,
      env: { BACKUP_DIR: backupDir }
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain('Peringatan:');
    expect(result.stderr).toContain('group/other');
    const archives = await tarGzFiles(backupDir);
    expect(archives).toHaveLength(1);
    expect(await modeOf(join(backupDir, archives[0]))).toBe(0o600);
  });

  it('regresi: pause dan unpause app produksi tetap mengapit docker run backup', async () => {
    const harness = await createHarness();

    const result = await runScript(harness, backupScriptPath, [], {
      cwd: repoRoot,
      env: {
        VOLUME_NAME: 'kasrt-data',
        MOCK_EXISTING_VOLUMES: 'kasrt-data',
        MOCK_APP_RUNNING: '1'
      }
    });

    expect(result.exitCode).toBe(0);
    const lines = await readDockerLog(harness);
    const inspectIndex = lines.findIndex((line) => line.startsWith('volume inspect kasrt-data'));
    const pauseIndex = lines.findIndex((line) => line.includes(' pause app'));
    const runIndex = lines.findIndex((line) => line.startsWith('run --rm '));
    const unpauseIndex = lines.findIndex((line) => line.includes(' unpause app'));
    expect(inspectIndex).toBeGreaterThanOrEqual(0);
    expect(pauseIndex).toBeGreaterThan(inspectIndex);
    expect(runIndex).toBeGreaterThan(pauseIndex);
    expect(unpauseIndex).toBeGreaterThan(runIndex);
  });

  it('regresi: parent dan child direktori backup baru sama-sama dibuat mode 700', async () => {
    const harness = await createHarness();
    const parent = join(harness.root, 'parent-baru');
    const child = join(parent, 'child-baru');

    const result = await runScript(harness, backupScriptPath, [], {
      cwd: repoRoot,
      env: { BACKUP_DIR: child }
    });

    expect(result.exitCode).toBe(0);
    expect(await modeOf(parent)).toBe(0o700);
    expect(await modeOf(child)).toBe(0o700);
  });
});

describe('perilaku scripts/restore.sh', () => {
  it('T9: input arsip lama di dalam repo diterima; arsip pengaman default di HOME dan mode 600', async () => {
    const harness = await createHarness();
    const inputName = `tmp-restore-input-${process.pid}.tar.gz`;
    const inputPath = join(repoRoot, inputName);
    cleanupPaths.push(inputPath);
    await writeFile(inputPath, 'arsip fiktif untuk mock');

    const result = await runScript(harness, restoreScriptPath, [inputPath], {
      cwd: repoRoot,
      env: { VOLUME_NAME: 'kasrt-qa-b' },
      input: 'RESTORE\n'
    });

    expect(result.exitCode).toBe(0);
    const backupHome = join(harness.home, 'kasrt-backups');
    const safeties = (await tarGzFiles(backupHome)).filter((name) => name.startsWith('kasrt-pre-restore-'));
    expect(safeties).toHaveLength(1);
    const safetyPath = join(backupHome, safeties[0]);
    expect(await modeOf(safetyPath)).toBe(0o600);
    expect(await modeOf(backupHome)).toBe(0o700);
    expect(result.stdout).toContain(`Salinan data sebelum restore: ${safetyPath}`);
    expect((await readDockerLog(harness)).some((line) => line.startsWith('run --rm '))).toBe(true);
  });

  it('T10: output restore di dalam repo ditolak sebelum prompt RESTORE dan lifecycle Docker', async () => {
    const harness = await createHarness();
    const inputPath = join(harness.root, 'input.tar.gz');
    await writeFile(inputPath, 'arsip fiktif untuk mock');

    const result = await runScript(harness, restoreScriptPath, [inputPath], {
      cwd: repoRoot,
      env: {
        BACKUP_DIR: repoRoot,
        VOLUME_NAME: 'kasrt-qa-b',
        MOCK_APP_RUNNING: '1'
      },
      input: 'RESTORE\n'
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('Direktori backup harus berada di luar repo.');
    expect(result.stdout).not.toContain('Ketik RESTORE');
    expect(await readDockerLog(harness)).toEqual([]);
  });


  it('regresi: stop dan start app produksi tetap mengapit docker run restore yang berhasil', async () => {
    const harness = await createHarness();
    const inputPath = join(harness.root, 'input-produksi.tar.gz');
    await writeFile(inputPath, 'arsip fiktif untuk mock');

    const result = await runScript(harness, restoreScriptPath, [inputPath], {
      cwd: repoRoot,
      env: {
        VOLUME_NAME: 'kasrt-data',
        MOCK_EXISTING_VOLUMES: 'kasrt-data',
        MOCK_APP_RUNNING: '1'
      },
      input: 'RESTORE\n'
    });

    expect(result.exitCode).toBe(0);
    const lines = await readDockerLog(harness);
    const stopIndex = lines.findIndex((line) => line.includes(' stop app'));
    const runIndex = lines.findIndex((line) => line.startsWith('run --rm '));
    const startIndex = lines.findIndex((line) => line.includes(' start app'));
    expect(stopIndex).toBeGreaterThanOrEqual(0);
    expect(runIndex).toBeGreaterThan(stopIndex);
    expect(startIndex).toBeGreaterThan(runIndex);
  });

  it('perintah arsip pengaman restore chmod sebelum penghapusan isi volume dan ekstraksi input', () => {
    const source = readFileSync(restoreScriptPath, 'utf8');
    order(source, [
      'tar czf',
      'chmod 600',
      'find /data -mindepth 1 -delete',
      'tar xzf'
    ]);
  });
});

describe('kontrak permission script backup/restore', () => {
  it('backup menurunkan umask 077 lalu chmod arsip 600 di container', () => {
    const source = readFileSync(backupScriptPath, 'utf8');
    order(source, [
      'umask 077',
      'tar czf',
      'chmod 600'
    ]);
    expect(source).not.toContain('eval ');
  });
});
