/**
 * SEP-24 transaction statuses and the transitions AnchorSandbox allows between them.
 * Followed: SEP-24 v3.8.0, section "Transaction History" (status list).
 */
export const STATUSES = [
  'incomplete',
  'pending_user_transfer_start',
  'pending_user_transfer_complete',
  'pending_external',
  'pending_anchor',
  'on_hold',
  'pending_stellar',
  'pending_trust',
  'pending_user',
  'completed',
  'refunded',
  'expired',
  'no_market',
  'too_small',
  'too_large',
  'error',
] as const;

export type Status = (typeof STATUSES)[number];
export type Kind = 'deposit' | 'withdrawal';

export const FINAL_STATUSES: ReadonlySet<Status> = new Set<Status>([
  'completed',
  'refunded',
  'expired',
  'no_market',
  'too_small',
  'too_large',
  'error',
]);

export function isStatus(value: unknown): value is Status {
  return typeof value === 'string' && (STATUSES as readonly string[]).includes(value);
}

export function isFinal(status: Status): boolean {
  return FINAL_STATUSES.has(status);
}

/** Statuses that only make sense for one kind of transaction. */
const KIND_ONLY: Partial<Record<Status, Kind>> = {
  pending_user_transfer_complete: 'withdrawal',
  pending_trust: 'deposit',
  no_market: 'deposit',
};

/**
 * Allowed transitions. Every final status is reachable only from non-final statuses,
 * and nothing leaves a final status.
 */
const TRANSITIONS: Record<Status, readonly Status[]> = {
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

export interface TransitionCheck {
  ok: boolean;
  reason?: string;
}

export function checkTransition(kind: Kind, from: Status, to: Status): TransitionCheck {
  const only = KIND_ONLY[to];
  if (only && only !== kind) {
    return { ok: false, reason: `${to} is only used for ${only} transactions` };
  }
  if (isFinal(from)) {
    return { ok: false, reason: `${from} is a final status; nothing may follow it` };
  }
  if (from === to) {
    return { ok: false, reason: `transaction is already ${from}` };
  }
  if (!TRANSITIONS[from].includes(to)) {
    return { ok: false, reason: `${from} cannot change to ${to}` };
  }
  return { ok: true };
}

export function canTransition(kind: Kind, from: Status, to: Status): boolean {
  return checkTransition(kind, from, to).ok;
}

export class TransitionError extends Error {
  readonly from: Status;
  readonly to: Status;
  constructor(from: Status, to: Status, reason: string) {
    super(reason);
    this.name = 'TransitionError';
    this.from = from;
    this.to = to;
  }
}

export function assertTransition(kind: Kind, from: Status, to: Status): void {
  const r = checkTransition(kind, from, to);
  if (!r.ok) throw new TransitionError(from, to, r.reason ?? 'refused');
}

/** The statuses a transaction may move to next. */
export function nextStatuses(kind: Kind, from: Status): Status[] {
  return STATUSES.filter((to) => canTransition(kind, from, to));
}

/** Plain-language explanation of each status, shown in the inspector. */
export const STATUS_DESCRIPTIONS: Record<Status, string> = {
  incomplete: 'Waiting for the user to finish the interactive form.',
  pending_user_transfer_start: 'Waiting for the user to send funds to the anchor.',
  pending_user_transfer_complete:
    'The anchor received the Stellar payment; off-chain funds are ready to collect.',
  pending_external:
    'Submitted to an external network (for example a bank) and awaiting confirmation.',
  pending_anchor: 'The anchor is processing the transaction internally.',
  on_hold: 'Held for additional checks after the anchor received funds.',
  pending_stellar: 'Submitted to the Stellar network, awaiting confirmation.',
  pending_trust: 'The user must add a trustline for the asset before the deposit can complete.',
  pending_user: 'The user must take an extra action before the transaction can continue.',
  completed: 'Fully completed.',
  refunded: 'Fully refunded.',
  expired: 'Funds never arrived and the anchor gave up waiting.',
  no_market: 'No market was available to create the account.',
  too_small: 'The amount was below the minimum.',
  too_large: 'The amount was above the maximum.',
  error: 'Something went wrong; see the message.',
};
