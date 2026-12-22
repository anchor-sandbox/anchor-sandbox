import { describe, expect, it } from 'vitest';
import {
  FINAL_STATUSES,
  STATUSES,
  TransitionError,
  assertTransition,
  canTransition,
  checkTransition,
  nextStatuses,
  type Kind,
  type Status,
} from '../src/status.ts';

// An independent copy of the intended transition table. If src/status.ts drifts, this test says where.
const ALLOWED: Record<Status, Status[]> = {
  incomplete: [
    'pending_user_transfer_start',
    'pending_anchor',
    'pending_user',
    'pending_trust',
    'expired',
    'too_small',
    'too_large',
    'no_market',
    'error',
  ],
  pending_user: ['pending_user_transfer_start', 'pending_anchor', 'incomplete', 'expired', 'error'],
  pending_user_transfer_start: [
    'pending_user_transfer_complete',
    'pending_external',
    'pending_anchor',
    'on_hold',
    'pending_stellar',
    'pending_trust',
    'expired',
    'too_small',
    'too_large',
    'refunded',
    'error',
  ],
  pending_user_transfer_complete: ['pending_external', 'completed', 'refunded', 'error'],
  pending_external: [
    'pending_anchor',
    'pending_stellar',
    'on_hold',
    'completed',
    'refunded',
    'error',
  ],
  pending_anchor: [
    'pending_stellar',
    'pending_external',
    'pending_user_transfer_complete',
    'pending_trust',
    'pending_user',
    'on_hold',
    'completed',
    'refunded',
    'no_market',
    'error',
  ],
  on_hold: ['pending_anchor', 'pending_external', 'pending_stellar', 'refunded', 'error'],
  pending_stellar: ['completed', 'pending_trust', 'pending_anchor', 'error'],
  pending_trust: ['pending_stellar', 'pending_anchor', 'expired', 'refunded', 'error'],
  completed: [],
  refunded: [],
  expired: [],
  no_market: [],
  too_small: [],
  too_large: [],
  error: [],
};
const WITHDRAWAL_ONLY: Status[] = ['pending_user_transfer_complete'];
const DEPOSIT_ONLY: Status[] = ['pending_trust', 'no_market'];

function expected(kind: Kind, from: Status, to: Status): boolean {
  if (kind === 'deposit' && WITHDRAWAL_ONLY.includes(to)) return false;
  if (kind === 'withdrawal' && DEPOSIT_ONLY.includes(to)) return false;
  return ALLOWED[from].includes(to);
}

describe('status machine', () => {
  it('lists the sixteen SEP-24 statuses', () => {
    expect(STATUSES).toHaveLength(16);
    expect(new Set(STATUSES).size).toBe(16);
  });

  const cases: Array<[Kind, Status, Status, boolean]> = [];
  for (const kind of ['deposit', 'withdrawal'] as const) {
    for (const from of STATUSES)
      for (const to of STATUSES) cases.push([kind, from, to, expected(kind, from, to)]);
  }

  it.each(cases)('%s: %s -> %s allowed=%s', (kind, from, to, allowed) => {
    expect(canTransition(kind, from, to)).toBe(allowed);
    if (allowed) expect(() => assertTransition(kind, from, to)).not.toThrow();
    else {
      expect(() => assertTransition(kind, from, to)).toThrow(TransitionError);
      expect(checkTransition(kind, from, to).reason).toBeTruthy();
    }
  });

  it('never leaves a final status', () => {
    for (const s of FINAL_STATUSES) {
      expect(nextStatuses('deposit', s)).toEqual([]);
      expect(nextStatuses('withdrawal', s)).toEqual([]);
    }
  });

  it('every non-final status can reach a final status', () => {
    for (const kind of ['deposit', 'withdrawal'] as const) {
      for (const s of STATUSES) {
        if (FINAL_STATUSES.has(s)) continue;
        const seen = new Set<Status>([s]);
        const queue: Status[] = [s];
        let reachesFinal = false;
        while (queue.length) {
          const cur = queue.shift()!;
          for (const n of nextStatuses(kind, cur)) {
            if (FINAL_STATUSES.has(n)) reachesFinal = true;
            if (!seen.has(n)) {
              seen.add(n);
              queue.push(n);
            }
          }
        }
        expect(reachesFinal, `${kind} ${s}`).toBe(true);
      }
    }
  });

  it('explains why a change is refused', () => {
    expect(checkTransition('deposit', 'completed', 'error').reason).toMatch(/final/);
    expect(
      checkTransition('deposit', 'pending_anchor', 'pending_user_transfer_complete').reason,
    ).toMatch(/withdrawal/);
    expect(checkTransition('withdrawal', 'incomplete', 'incomplete').reason).toMatch(/already/);
  });
});
