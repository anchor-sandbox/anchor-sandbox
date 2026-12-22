import type { ChallengeVariant } from './scenarios.ts';
import type { Kind, Status } from './status.ts';

/**
 * Everything the server can observe about a wallet. Grading works only from these records,
 * so a rule can never claim to know something the sandbox did not see.
 */
export type Observation =
  | RequestObservation
  | ChallengeObservation
  | ChallengeSubmittedObservation
  | TokenIssuedObservation
  | StatusChangeObservation
  | PaymentObservation
  | InteractiveObservation;

interface Base {
  /** Milliseconds since the Unix epoch. */
  at: number;
}

export interface RequestObservation extends Base {
  type: 'request';
  method: string;
  /** Route pattern, for example "/sep24/transaction". */
  route: string;
  status: number;
  /** Who made the request: the JWT subject if authenticated, else "ip:<address>". */
  client: string;
  account?: string;
  txId?: string;
  /** Set when the request carried a JWT that had expired. */
  expiredToken?: boolean;
  /** Set when the response was a 429 with this Retry-After value. */
  retryAfterSeconds?: number;
}

export interface ChallengeObservation extends Base {
  type: 'challenge';
  sep: '10' | '45';
  account: string;
  challengeId: string;
  variant: ChallengeVariant;
}

export interface ChallengeSubmittedObservation extends Base {
  type: 'challenge_submitted';
  sep: '10' | '45';
  account: string;
  challengeId: string;
  variant: ChallengeVariant;
  accepted: boolean;
  reason?: string;
}

export interface TokenIssuedObservation extends Base {
  type: 'token_issued';
  sep: '10' | '45';
  account: string;
  expiresAt: number;
}

export interface StatusChangeObservation extends Base {
  type: 'status_change';
  txId: string;
  kind: Kind;
  from: Status | null;
  to: Status;
}

export interface PaymentObservation extends Base {
  type: 'payment';
  /** Transaction the payment was matched to, if any. */
  txId?: string;
  from: string;
  /** Destination as paid (G..., M... or C...). */
  to: string;
  memo?: string;
  muxedId?: string;
  amount: string;
  /** Pending withdrawals from the same sender when the payment arrived (for unmatched payments). */
  candidateTxIds?: string[];
  expected?: { to: string; memo?: string; memoType?: string; amount: string };
  statusAtReceipt?: Status;
  duplicate?: boolean;
  matched: boolean;
  hash: string;
  simulated: boolean;
}

export interface InteractiveObservation extends Base {
  type: 'interactive';
  txId: string;
  event: 'opened' | 'completed' | 'closed_early';
}
