import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const wrapperPath = join(repoRoot, 'scripts/reset-passphrase.sh');

const expectScript = `
log_user 1
set timeout 8
set script_path [lindex $argv 0]
set response [lindex $argv 1]
set send_response [lindex $argv 2]
spawn sh $script_path
expect {
  -exact "Ketik RESET untuk melanjutkan: " {
    if {$send_response == "1"} {
      send -- "$response\\r"
    }
    exp_continue
  }
  eof {}
  timeout {
    exit 98
  }
}
set result [wait]
exit [lindex $result 3]
`;

const mockDockerScript = `#!/bin/sh
log=\${MOCK_DOCKER_LOG:-/dev/null}
printf '%s\n' "$*" >> "$log" 2>/dev/null || true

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
  if [ "\${MOCK_VOLUME_EXISTS:-0}" = '1' ]; then
    exit 0
  fi
  exit 1
fi

if [ "$1" = 'compose' ]; then
  subcommand=
  for arg in "$@"; do
    case $arg in
      ps|stop|start|run) subcommand=$arg ;;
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
    run)
      exit "\${MOCK_HELPER_STATUS:-0}"
      ;;
  esac
  exit 0
fi

if [ "$1" = 'run' ]; then
  backup_host=
  archive_name=
  previous=
  for arg in "$@"; do
    if [ "$previous" = '-v' ]; then
      case $arg in
        *:/backup) backup_host=\${arg%:/backup} ;;
      esac
    fi
    case $arg in
      /backup/*) archive_name=\${arg#/backup/} ;;
    esac
    previous=$arg
  done
  if [ -n "$backup_host" ] && [ -n "$archive_name" ]; then
    mkdir -p "$backup_host"
    printf 'mock backup\n' > "$backup_host/$archive_name"
  fi
  exit 0
fi

exit 0
`;

type Harness = {
  root: string;
  mockBin: string;
  home: string;
  backupDir: string;
  dockerLog: string;
  expectScriptPath: string;
};

type RunResult = {
  exitCode: number;
  output: string;
};

const cleanupPaths: string[] = [];

async function createHarness(): Promise<Harness> {
  const root = await mkdtemp(join(tmpdir(), 'kasrt-reset-wrapper-'));
  cleanupPaths.push(root);
  const mockBin = join(root, 'mock-bin');
  const home = join(root, 'home');
  await mkdir(mockBin, { recursive: true });
  await mkdir(home, { recursive: true });
  const dockerPath = join(mockBin, 'docker');
  await writeFile(dockerPath, mockDockerScript, { mode: 0o755 });
  await chmod(dockerPath, 0o755);
  const expectScriptPath = join(root, 'drive-reset.tcl');
  await writeFile(expectScriptPath, expectScript);
  const dockerLog = join(root, 'docker.log');
  await writeFile(dockerLog, '');
  return {
    root,
    mockBin,
    home,
    backupDir: join(root, 'backups'),
    dockerLog,
    expectScriptPath
  };
}

afterEach(async () => {
  while (cleanupPaths.length > 0) {
    const path = cleanupPaths.pop();
    if (path) {
      await rm(path, { recursive: true, force: true });
    }
  }
  await rm(join(repoRoot, 'tmp-backup-inside-repo-test'), { recursive: true, force: true });
});

function baseEnv(harness: Harness, overrides: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: `${harness.mockBin}:${process.env.PATH ?? ''}`,
    HOME: harness.home,
    TERM: 'xterm',
    MOCK_DOCKER_LOG: harness.dockerLog,
    MOCK_DOCKER_INSPECT_COUNT_FILE: join(harness.root, 'inspect-count'),
    VOLUME_NAME: 'kasrt-reset-test',
    BACKUP_DIR: harness.backupDir,
    ...overrides
  };
}

function runWrapper(harness: Harness, options: {
  cwd: string;
  env?: Record<string, string>;
  response?: string;
  sendResponse?: boolean;
}): Promise<RunResult> {
  const response = options.response ?? 'RESET';
  const sendResponse = options.sendResponse === false ? '0' : '1';
  return new Promise((resolve, reject) => {
    const child = spawn('expect', [harness.expectScriptPath, wrapperPath, response, sendResponse], {
      cwd: options.cwd,
      env: baseEnv(harness, options.env),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`wrapper behavior test timeout. Output: ${output}`));
    }, 12000);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code ?? -1, output });
    });
  });
}

async function readDockerLog(harness: Harness): Promise<string[]> {
  const content = await readFile(harness.dockerLog, 'utf8');
  return content.split('\n').filter((line) => line.length > 0);
}

function countLines(lines: string[], needle: string): number {
  return lines.filter((line) => line.includes(needle)).length;
}

describe('perilaku scripts/reset-passphrase.sh', () => {
  it('menolak BACKUP_DIR relatif yang menunjuk repo sebelum memanggil Docker atau backup', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: repoRoot,
      env: { BACKUP_DIR: '.' }
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain('Direktori backup harus berada di luar repo.');
    expect(await readDockerLog(harness)).toEqual([]);
  });

  it('menolak BACKUP_DIR absolut di bawah repo tanpa membuat direktori itu', async () => {
    const harness = await createHarness();
    const backupInsideRepo = join(repoRoot, 'tmp-backup-inside-repo-test');

    const result = await runWrapper(harness, {
      cwd: repoRoot,
      env: { BACKUP_DIR: backupInsideRepo }
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain('Direktori backup harus berada di luar repo.');
    expect(await readdir(repoRoot)).not.toContain('tmp-backup-inside-repo-test');
    expect(await readDockerLog(harness)).toEqual([]);
  });

  it('menolak BACKUP_DIR symlink yang menuju repo', async () => {
    const harness = await createHarness();
    const linkToRepo = join(harness.root, 'link-to-repo');
    await symlink(repoRoot, linkToRepo, 'dir');

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: { BACKUP_DIR: linkToRepo }
    });

    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain('Direktori backup harus berada di luar repo.');
    expect(await readDockerLog(harness)).toEqual([]);
  });

  it('menerima BACKUP_DIR relatif di luar repo dan membuat arsip mock di lokasi fisik itu', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: {
        BACKUP_DIR: 'backups',
        MOCK_VOLUME_EXISTS: '1'
      }
    });

    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('Backup dibuat:');
    expect((await readdir(harness.backupDir)).filter((name) => name.endsWith('.tar.gz'))).toHaveLength(1);
    const lines = await readDockerLog(harness);
    expect(lines.some((line) => line.startsWith('volume inspect kasrt-reset-test'))).toBe(true);
    expect(lines.some((line) => line.startsWith('run --rm '))).toBe(true);
    expect(lines.some((line) => line.includes('reset-passphrase.js'))).toBe(true);
  });

  it('konfirmasi selain RESET batal tanpa memanggil inspect volume atau backup', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: harness.root,
      response: 'reset',
      env: {
        MOCK_VOLUME_EXISTS: '1'
      }
    });

    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('Reset passphrase dibatalkan: konfirmasi tidak cocok.');
    expect(await readDockerLog(harness)).toEqual([]);
    await expect(readdir(harness.backupDir)).rejects.toThrow();
  });

  it('menolak volume yang tidak ada tanpa membuat arsip atau menghentikan app', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: {
        VOLUME_NAME: 'kasrt-data',
        MOCK_VOLUME_EXISTS: '0',
        MOCK_APP_RUNNING: '1'
      }
    });

    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('Volume kasrt-data tidak ditemukan');
    const lines = await readDockerLog(harness);
    expect(lines.some((line) => line.startsWith('volume inspect kasrt-data'))).toBe(true);
    expect(countLines(lines, ' stop app')).toBe(0);
    expect(countLines(lines, 'run --rm ')).toBe(0);
    await expect(readdir(harness.backupDir)).rejects.toThrow();
  });

  it('reset sukses tetapi start app gagal menghasilkan exit nonzero dan pesan status commit', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: {
        VOLUME_NAME: 'kasrt-data',
        MOCK_VOLUME_EXISTS: '1',
        MOCK_APP_RUNNING: '1',
        MOCK_HELPER_STATUS: '0',
        MOCK_START_FAIL: '1'
      }
    });

    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('Reset database sudah commit, tetapi service app gagal dijalankan kembali.');
    const lines = await readDockerLog(harness);
    const stopIndex = lines.findIndex((line) => line.includes(' stop app'));
    const helperIndex = lines.findIndex((line) => line.includes('reset-passphrase.js'));
    const startIndex = lines.findIndex((line) => line.includes(' start app'));
    expect(stopIndex).toBeGreaterThanOrEqual(0);
    expect(helperIndex).toBeGreaterThan(stopIndex);
    expect(startIndex).toBeGreaterThan(helperIndex);
    expect(countLines(lines, ' start app')).toBe(1);
  });


  it('menolak BACKUP_DIR symlink/../ yang secara fisik berada di dalam repo', async () => {
    const harness = await createHarness();
    const linkToScripts = join(harness.root, 'link-ke-scripts');
    await symlink(join(repoRoot, 'scripts'), linkToScripts, 'dir');

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: {
        BACKUP_DIR: `${linkToScripts}/../output-sembunyi`,
        MOCK_VOLUME_EXISTS: '1'
      }
    });

    expect(result.exitCode).toBe(2);
    expect(result.output).toContain('Direktori backup harus berada di luar repo.');
    expect(await readDockerLog(harness)).toEqual([]);
  });

  it('inspect volume kedua yang gagal di backup menghentikan reset sebelum stop app atau helper', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: {
        VOLUME_NAME: 'kasrt-data',
        MOCK_VOLUME_EXISTS: '1',
        MOCK_VOLUME_FAIL_ON_SECOND_INSPECT: '1',
        MOCK_APP_RUNNING: '1'
      }
    });

    expect(result.exitCode).toBe(1);
    expect(result.output).toContain('Volume kasrt-data tidak ditemukan atau Docker tidak tersedia. Periksa VOLUME_NAME.');
    const lines = await readDockerLog(harness);
    expect(countLines(lines, 'volume inspect kasrt-data')).toBe(2);
    expect(countLines(lines, ' stop app')).toBe(0);
    expect(countLines(lines, 'reset-passphrase.js')).toBe(0);
    expect(countLines(lines, 'run --rm ')).toBe(0);
    await expect(readdir(harness.backupDir)).rejects.toThrow();
  });

  it('helper gagal tetap mencoba start app dan status helper diteruskan bila start berhasil', async () => {
    const harness = await createHarness();

    const result = await runWrapper(harness, {
      cwd: harness.root,
      env: {
        VOLUME_NAME: 'kasrt-data',
        MOCK_VOLUME_EXISTS: '1',
        MOCK_APP_RUNNING: '1',
        MOCK_HELPER_STATUS: '7'
      }
    });

    expect(result.exitCode).toBe(7);
    expect(result.output).not.toContain('service app gagal dijalankan kembali');
    const lines = await readDockerLog(harness);
    expect(countLines(lines, 'reset-passphrase.js')).toBe(1);
    expect(countLines(lines, ' start app')).toBe(1);
  });
});
