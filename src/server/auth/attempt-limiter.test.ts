import { describe, expect, it } from 'vitest';
import { createAttemptLimiter } from './attempt-limiter.js';

function makeLimiter({ windowMs = 60_000, maxAttempts = 5, maxKeys = 10_000 } = {}) {
  let currentTime = 0;
  const limiter = createAttemptLimiter({
    windowMs,
    maxAttempts,
    maxKeys,
    now: () => currentTime
  });
  return {
    limiter,
    advance(ms: number) {
      currentTime += ms;
    }
  };
}

describe('createAttemptLimiter', () => {
  it('isLimited bersifat read-only untuk key baru dan tidak mengonsumsi slot', () => {
    const { limiter } = makeLimiter({ maxKeys: 1 });

    expect(limiter.isLimited('u:phantom')).toBe(false);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:target');
    }

    expect(limiter.isLimited('u:target')).toBe(true);
  });

  it('record saat map penuh menyapu key kosong kedaluwarsa tanpa menghapus penghitung aktif', () => {
    const { limiter, advance } = makeLimiter({ windowMs: 10_000, maxKeys: 2 });

    limiter.record('u:kedaluwarsa');
    advance(9_000);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:target');
    }
    advance(1_001);

    limiter.record('u:baru');

    expect(limiter.isLimited('u:target')).toBe(true);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      limiter.record('u:baru');
    }
    expect(limiter.isLimited('u:baru')).toBe(true);
  });

  it('membuang record key baru saat semua slot berisi penghitung aktif tanpa menghapus penghitung lama', () => {
    const { limiter } = makeLimiter({ maxKeys: 1 });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:target');
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:baru');
    }

    expect(limiter.isLimited('u:target')).toBe(true);
    expect(limiter.isLimited('u:baru')).toBe(false);
  });

  it('flood lebih dari 1000 key tidak me-reset penghitung target yang masih aktif', () => {
    const { limiter } = makeLimiter({ maxKeys: 1_200 });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:bendahara');
    }
    for (let index = 0; index < 1_200; index += 1) {
      limiter.record(`u:fiktif${String(index).padStart(4, '0')}`);
    }

    expect(limiter.isLimited('u:bendahara')).toBe(true);
  });

  it('membebaskan counter setelah jendela lewat', () => {
    const { limiter, advance } = makeLimiter({ windowMs: 60_000 });

    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:target');
    }
    expect(limiter.isLimited('u:target')).toBe(true);

    advance(60_001);

    expect(limiter.isLimited('u:target')).toBe(false);
    limiter.record('u:target');
    expect(limiter.isLimited('u:target')).toBe(false);
  });

  it('clear menghapus key target saja', () => {
    const { limiter } = makeLimiter();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      limiter.record('u:target');
      limiter.record('u:lain');
    }
    limiter.clear('u:target');

    expect(limiter.isLimited('u:target')).toBe(false);
    expect(limiter.isLimited('u:lain')).toBe(true);
  });
});
