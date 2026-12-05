import { describe, expect, it } from 'vitest';

import { RateLimiter } from '#src/logging/rate-limit.ts';

const LIMIT = 30;
const WINDOW_MS = 60_000;

function limiterWithClock(): { limiter: RateLimiter; advance: (ms: number) => void } {
  let current = 0;
  const limiter = new RateLimiter(LIMIT, WINDOW_MS, () => current);
  return {
    limiter,
    advance: (ms) => {
      current += ms;
    },
  };
}

describe('RateLimiter', () => {
  it('allows the limit within one window and refuses the next call', () => {
    const { limiter } = limiterWithClock();
    for (let call = 0; call < LIMIT; call += 1) {
      expect(limiter.tryAcquire('wallet-a')).toBe(true);
    }

    expect(limiter.tryAcquire('wallet-a')).toBe(false);
  });

  it('tracks each key separately', () => {
    const { limiter } = limiterWithClock();
    for (let call = 0; call < LIMIT; call += 1) {
      limiter.tryAcquire('wallet-a');
    }

    expect(limiter.tryAcquire('wallet-b')).toBe(true);
  });

  it('allows the key again once the window has passed', () => {
    const { limiter, advance } = limiterWithClock();
    for (let call = 0; call < LIMIT; call += 1) {
      limiter.tryAcquire('wallet-a');
    }

    advance(WINDOW_MS + 1);

    expect(limiter.tryAcquire('wallet-a')).toBe(true);
  });
});
