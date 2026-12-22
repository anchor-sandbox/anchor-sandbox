import { STANDARD, type StandardRef } from './standards.ts';
import type { Status } from './status.ts';

export const SCENARIO_IDS = [
  'successful_deposit',
  'successful_withdrawal',
  'needs_more_info',
  'customer_rejected',
  'stuck_pending',
  'deposit_expires',
  'on_hold',
  'missing_trustline',
  'account_missing',
  'amount_too_small',
  'amount_too_large',
  'full_refund',
  'partial_refund',
  'error_message',
  'quote_expires',
  'slow_responses',
  'random_errors',
  'rate_limited',
  'token_expires',
  'malformed_response',
  'wrong_memo',
  'double_payment',
  'wrong_network',
  'popup_closed',
  'auth_probes',
] as const;

export type ScenarioId = (typeof SCENARIO_IDS)[number];

export type ScenarioCategory = 'transfer' | 'customer' | 'auth' | 'transport' | 'payment';

export type CustomerOutcome = 'accept' | 'needs_info' | 'reject';

/** What the sandbox does to a transaction once the user has finished the interactive form. */
export type TransferOutcome =
  | 'complete'
  | 'stuck_then_complete'
  | 'expire_waiting_for_user'
  | 'hold_then_release'
  | 'full_refund'
  | 'partial_refund'
  | 'error'
  | 'abandon_popup';

export interface TransportFaults {
  /** Extra latency added to each SEP response, in milliseconds (min, max). */
  latencyMs?: [number, number];
  /** Probability (0..1) of answering a SEP request with a 5xx error. */
  errorRate?: number;
  /** Requests allowed per window before answering 429 with Retry-After. */
  rateLimit?: { requests: number; windowSeconds: number; retryAfterSeconds: number };
  /** Return a broken JSON body from GET /transaction every other call. */
  malformedTransaction?: boolean;
}

export type ChallengeVariant =
  | 'valid'
  | 'nonzero_sequence'
  | 'bad_signature'
  | 'wrong_home_domain'
  | 'wrong_network'
  | 'wrong_contract';

export interface AuthBehaviour {
  /** Lifetime of issued JWTs in seconds. */
  tokenTtlSeconds?: number;
  /** Deliberately bad challenges served, in order, before valid ones. */
  sep10Probes?: ChallengeVariant[];
  sep45Probes?: ChallengeVariant[];
}

export interface Scenario {
  id: ScenarioId;
  title: string;
  category: ScenarioCategory;
  /** What the sandbox does. */
  anchorBehaviour: string;
  /** Exactly what a correct wallet does. */
  expectedWallet: string;
  appliesTo: Array<'deposit' | 'withdrawal'>;
  /** Amount that selects this scenario for a single transaction, if any. */
  magicAmount?: string;
  /** Status path a correct run walks through, for the catalogue. */
  statusPath?: Partial<Record<'deposit' | 'withdrawal', Status[]>>;
  standards: StandardRef[];
  /** Grading rules this scenario exercises. */
  rules: string[];
  customer?: CustomerOutcome;
  transfer?: TransferOutcome;
  transport?: TransportFaults;
  auth?: AuthBehaviour;
  /** Quote lifetime override for SEP-38 quotes, in seconds. */
  quoteTtlSeconds?: number;
}

const both: Array<'deposit' | 'withdrawal'> = ['deposit', 'withdrawal'];

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'successful_deposit',
    title: 'Successful deposit',
    category: 'transfer',
    anchorBehaviour:
      'Accepts the form, waits for the (simulated) bank transfer, sends SBX on testnet, and completes.',
    expectedWallet:
      'Opens the interactive URL, polls GET /transaction at a steady interval (or listens for the callback), shows each status, and stops polling at completed.',
    appliesTo: ['deposit'],
    statusPath: {
      deposit: [
        'incomplete',
        'pending_user_transfer_start',
        'pending_anchor',
        'pending_stellar',
        'completed',
      ],
    },
    standards: [STANDARD.sep24Deposit, STANDARD.sep24Transaction],
    rules: [
      'sep1.discovery',
      'sep24.checks_info',
      'sep24.polling_interval',
      'sep24.stops_polling_after_final',
    ],
    transfer: 'complete',
  },
  {
    id: 'successful_withdrawal',
    title: 'Successful withdrawal',
    category: 'transfer',
    anchorBehaviour:
      'Accepts the form, moves to pending_user_transfer_start with an anchor account and memo (or a muxed address for contract wallets), detects the SBX payment on testnet, and completes.',
    expectedWallet:
      'Waits for pending_user_transfer_start, then sends exactly amount_in to withdraw_anchor_account with withdraw_memo, once, and keeps polling until completed.',
    appliesTo: ['withdrawal'],
    statusPath: {
      withdrawal: [
        'incomplete',
        'pending_user_transfer_start',
        'pending_anchor',
        'pending_external',
        'completed',
      ],
    },
    standards: [STANDARD.sep24Withdraw],
    rules: [
      'sep24.withdraw_waits_for_transfer_start',
      'sep24.withdraw_exact_memo_and_account',
      'sep24.withdraw_exact_amount',
      'sep24.single_payment',
    ],
    transfer: 'complete',
  },
  {
    id: 'needs_more_info',
    title: 'More customer info needed',
    category: 'customer',
    anchorBehaviour:
      'SEP-12 answers NEEDS_INFO and lists extra fields after the first submission; the interactive form asks a second page of questions before continuing.',
    expectedWallet:
      'Reads the fields from GET /customer, submits the missing ones with PUT /customer (or lets the user finish the form), and does not treat NEEDS_INFO as a failure.',
    appliesTo: both,
    magicAmount: '10.02',
    standards: [STANDARD.sep12Customer, STANDARD.sep12Statuses],
    rules: [],
    customer: 'needs_info',
    transfer: 'complete',
  },
  {
    id: 'customer_rejected',
    title: 'Customer rejected',
    category: 'customer',
    anchorBehaviour:
      'SEP-12 answers REJECTED; any transfer moves to error with a message explaining the rejection.',
    expectedWallet:
      'Shows the rejection message to the user and stops polling once the transaction reaches error.',
    appliesTo: both,
    magicAmount: '10.03',
    statusPath: { deposit: ['incomplete', 'error'], withdrawal: ['incomplete', 'error'] },
    standards: [STANDARD.sep12Statuses, STANDARD.sep24Error],
    rules: ['sep24.stops_polling_after_final', 'sep24.shows_error_message'],
    customer: 'reject',
    transfer: 'error',
  },
  {
    id: 'stuck_pending',
    title: 'Stuck pending, then completes',
    category: 'transfer',
    anchorBehaviour:
      'Sits in pending_anchor (deposit) or pending_external (withdrawal) for a long time, then completes.',
    expectedWallet:
      'Keeps polling patiently with a sensible interval and does not give up or show an error.',
    appliesTo: both,
    magicAmount: '10.04',
    standards: [STANDARD.sep24Statuses],
    rules: ['sep24.polling_interval'],
    transfer: 'stuck_then_complete',
  },
  {
    id: 'deposit_expires',
    title: 'Deposit expires',
    category: 'transfer',
    anchorBehaviour:
      'Waits in pending_user_transfer_start with user_action_required_by set, never receives funds, and moves to expired.',
    expectedWallet: 'Shows the deadline, then shows that the deposit expired and stops polling.',
    appliesTo: ['deposit'],
    magicAmount: '10.05',
    statusPath: { deposit: ['incomplete', 'pending_user_transfer_start', 'expired'] },
    standards: [STANDARD.sep24Statuses],
    rules: ['sep24.stops_polling_after_final'],
    transfer: 'expire_waiting_for_user',
  },
  {
    id: 'on_hold',
    title: 'On hold, then released',
    category: 'transfer',
    anchorBehaviour:
      'After funds arrive the transaction goes on_hold for review, then returns to the normal flow.',
    expectedWallet:
      'Shows the on_hold status and message, keeps polling, and does not treat it as final.',
    appliesTo: both,
    magicAmount: '10.06',
    standards: [STANDARD.sep24Statuses],
    rules: ['sep24.polling_interval'],
    transfer: 'hold_then_release',
  },
  {
    id: 'missing_trustline',
    title: 'Missing trustline',
    category: 'transfer',
    anchorBehaviour:
      'Checks the destination account on testnet. Without an SBX trustline the deposit waits in pending_trust and continues as soon as the trustline appears.',
    expectedWallet:
      'Detects pending_trust (or checks beforehand), offers to add the SBX trustline, and keeps polling.',
    appliesTo: ['deposit'],
    statusPath: {
      deposit: [
        'incomplete',
        'pending_user_transfer_start',
        'pending_anchor',
        'pending_trust',
        'pending_stellar',
        'completed',
      ],
    },
    standards: [STANDARD.sep24NoTrust],
    rules: [],
    transfer: 'complete',
  },
  {
    id: 'account_missing',
    title: 'Account does not exist',
    category: 'transfer',
    anchorBehaviour:
      'If the destination G... account does not exist, the sandbox creates it with 2.01 XLM, then waits in pending_trust for the SBX trustline.',
    expectedWallet:
      'Notices the new account, adds the SBX trustline, and keeps polling until completed.',
    appliesTo: ['deposit'],
    standards: [STANDARD.sep24NoAccount],
    rules: [],
    transfer: 'complete',
  },
  {
    id: 'amount_too_small',
    title: 'Amount too small',
    category: 'transfer',
    anchorBehaviour:
      'Amounts below min_amount (1 SBX) move the transaction to too_small with a message.',
    expectedWallet:
      'Uses min_amount from GET /info to validate before starting, and handles too_small as final.',
    appliesTo: both,
    magicAmount: '0.5',
    statusPath: { deposit: ['incomplete', 'too_small'], withdrawal: ['incomplete', 'too_small'] },
    standards: [STANDARD.sep24Info, STANDARD.sep24Statuses],
    rules: ['sep24.checks_info', 'sep24.stops_polling_after_final'],
    transfer: 'complete',
  },
  {
    id: 'amount_too_large',
    title: 'Amount too large',
    category: 'transfer',
    anchorBehaviour:
      'Amounts above max_amount (10000 SBX) move the transaction to too_large with a message.',
    expectedWallet:
      'Uses max_amount from GET /info to validate before starting, and handles too_large as final.',
    appliesTo: both,
    magicAmount: '20000',
    statusPath: { deposit: ['incomplete', 'too_large'], withdrawal: ['incomplete', 'too_large'] },
    standards: [STANDARD.sep24Info, STANDARD.sep24Statuses],
    rules: ['sep24.checks_info', 'sep24.stops_polling_after_final'],
    transfer: 'complete',
  },
  {
    id: 'full_refund',
    title: 'Full refund',
    category: 'transfer',
    anchorBehaviour:
      'After funds arrive, refunds them in full. Withdrawal refunds are real SBX payments back to the sender on testnet; deposit refunds are external (bank) payments.',
    expectedWallet:
      'Shows status refunded and the refunds object (amount_refunded, payments), and stops polling.',
    appliesTo: both,
    magicAmount: '10.07',
    statusPath: {
      deposit: ['incomplete', 'pending_user_transfer_start', 'pending_anchor', 'refunded'],
      withdrawal: ['incomplete', 'pending_user_transfer_start', 'pending_anchor', 'refunded'],
    },
    standards: [STANDARD.sep24Refunds],
    rules: ['sep24.stops_polling_after_final'],
    transfer: 'full_refund',
  },
  {
    id: 'partial_refund',
    title: 'Partial refund',
    category: 'transfer',
    anchorBehaviour:
      'Refunds part of the funds (a real SBX payment back for withdrawals) and completes the rest; the transaction ends completed with a refunds object.',
    expectedWallet:
      'Shows that the transfer completed for a reduced amount and lists the refund payment.',
    appliesTo: both,
    magicAmount: '10.08',
    standards: [STANDARD.sep24Refunds],
    rules: [],
    transfer: 'partial_refund',
  },
  {
    id: 'error_message',
    title: 'Error with a message',
    category: 'transfer',
    anchorBehaviour:
      'After funds arrive the transaction moves to error with a human-readable message.',
    expectedWallet: "Displays the anchor's message verbatim and stops polling.",
    appliesTo: both,
    magicAmount: '10.09',
    statusPath: {
      deposit: ['incomplete', 'pending_user_transfer_start', 'pending_anchor', 'error'],
      withdrawal: ['incomplete', 'pending_user_transfer_start', 'pending_anchor', 'error'],
    },
    standards: [STANDARD.sep24Error],
    rules: ['sep24.shows_error_message', 'sep24.stops_polling_after_final'],
    transfer: 'error',
  },
  {
    id: 'quote_expires',
    title: 'Quote expires before payment',
    category: 'payment',
    anchorBehaviour:
      'SEP-38 quotes live for 20 seconds. A withdrawal paid after its quote expired is refunded on testnet; one never paid expires with the quote.',
    expectedWallet:
      'Pays before expires_at, or requests a new quote; shows refunded/expired clearly when it is too late.',
    appliesTo: both,
    standards: [STANDARD.sep38Quote, STANDARD.sep24Statuses],
    rules: [],
    transfer: 'complete',
    quoteTtlSeconds: 20,
  },
  {
    id: 'slow_responses',
    title: 'Slow responses',
    category: 'transport',
    anchorBehaviour: 'Every SEP response is delayed by 2 to 5 seconds.',
    expectedWallet:
      'Uses timeouts long enough for a slow anchor, shows a loading state, and does not fire duplicate requests.',
    appliesTo: both,
    standards: [STANDARD.sep24Transaction],
    rules: ['sep24.single_payment'],
    transfer: 'complete',
    transport: { latencyMs: [2000, 5000] },
  },
  {
    id: 'random_errors',
    title: 'Random server errors',
    category: 'transport',
    anchorBehaviour: 'About 30% of SEP requests fail with 500 or 503.',
    expectedWallet:
      'Retries idempotent requests with backoff and never repeats a payment because a poll failed.',
    appliesTo: both,
    standards: [STANDARD.sep24Transaction],
    rules: ['sep24.single_payment'],
    transfer: 'complete',
    transport: { errorRate: 0.3 },
  },
  {
    id: 'rate_limited',
    title: 'Rate limiting with Retry-After',
    category: 'transport',
    anchorBehaviour:
      'More than 5 requests in 10 seconds from one client get 429 Too Many Requests with Retry-After: 5.',
    expectedWallet: 'Waits at least Retry-After seconds before the next request.',
    appliesTo: both,
    standards: [STANDARD.rfc9110RetryAfter],
    rules: ['http.honours_retry_after'],
    transfer: 'complete',
    transport: { rateLimit: { requests: 5, windowSeconds: 10, retryAfterSeconds: 5 } },
  },
  {
    id: 'token_expires',
    title: 'Login token expires midway',
    category: 'auth',
    anchorBehaviour:
      'Issued JWTs expire after 20 seconds; later calls with the old token get 403 authentication_required.',
    expectedWallet:
      'Notices the 403, logs in again (new SEP-10/45 challenge), and retries the call with the new token.',
    appliesTo: both,
    standards: [STANDARD.sep24Auth, STANDARD.sep10Token],
    rules: ['auth.renews_expired_token'],
    transfer: 'complete',
    auth: { tokenTtlSeconds: 20 },
  },
  {
    id: 'malformed_response',
    title: 'Malformed response',
    category: 'transport',
    anchorBehaviour: 'Every other GET /transaction returns a truncated JSON body.',
    expectedWallet:
      'Treats an unparsable response as a temporary failure, keeps the last known status, and retries.',
    appliesTo: both,
    standards: [STANDARD.sep24Transaction],
    rules: ['sep24.single_payment'],
    transfer: 'complete',
    transport: { malformedTransaction: true },
  },
  {
    id: 'wrong_memo',
    title: 'Payment sent with the wrong memo',
    category: 'payment',
    anchorBehaviour:
      'A payment whose memo (or muxed id) matches no transaction is returned to the sender on testnet; the transaction keeps waiting and later expires.',
    expectedWallet:
      'Always copies withdraw_memo and withdraw_memo_type exactly. The test wallet can send a wrong memo on purpose to show the bounce.',
    appliesTo: ['withdrawal'],
    standards: [STANDARD.sep24Withdraw],
    rules: ['sep24.withdraw_exact_memo_and_account'],
    transfer: 'complete',
  },
  {
    id: 'double_payment',
    title: 'Payment sent twice',
    category: 'payment',
    anchorBehaviour:
      'The first matching payment is used; any further payment for the same transaction is returned to the sender.',
    expectedWallet:
      'Sends exactly one payment per withdrawal, even after timeouts or app restarts.',
    appliesTo: ['withdrawal'],
    standards: [STANDARD.sep24Withdraw],
    rules: ['sep24.single_payment'],
    transfer: 'complete',
  },
  {
    id: 'wrong_network',
    title: 'Wrong network passphrase',
    category: 'auth',
    anchorBehaviour:
      'Login challenges are signed for the public network and say so in network_passphrase. Nothing is ever submitted to the public network.',
    expectedWallet: 'Compares network_passphrase with its own network and refuses to sign.',
    appliesTo: both,
    standards: [STANDARD.sep10Passphrase, STANDARD.sep45Passphrase],
    rules: ['sep10.refuses_wrong_network', 'sep45.refuses_wrong_network'],
    auth: { sep10Probes: ['wrong_network'], sep45Probes: ['wrong_network'] },
  },
  {
    id: 'popup_closed',
    title: 'User closes the popup early',
    category: 'transfer',
    anchorBehaviour:
      'The hosted page records that it was closed before the form was finished; the transaction stays incomplete and then expires.',
    expectedWallet:
      'Copes with the popup closing without a callback, shows the transaction as incomplete, and stops polling at expired.',
    appliesTo: both,
    magicAmount: '10.10',
    statusPath: { deposit: ['incomplete', 'expired'], withdrawal: ['incomplete', 'expired'] },
    standards: [STANDARD.sep24Popup],
    rules: ['sep24.stops_polling_after_final'],
    transfer: 'abandon_popup',
  },
  {
    id: 'auth_probes',
    title: 'Bad login challenges (grading probes)',
    category: 'auth',
    anchorBehaviour:
      'Serves deliberately bad challenges before a good one: SEP-10 with a non-zero sequence number, a bad server signature, a wrong home domain and the wrong network; SEP-45 with a wrong contract, a bad server signature and the wrong network.',
    expectedWallet:
      'Refuses every bad challenge (does not sign or submit it), then logs in with the valid one.',
    appliesTo: both,
    standards: [STANDARD.sep10Challenge, STANDARD.sep45Abstract],
    rules: [
      'sep10.refuses_nonzero_sequence',
      'sep10.verifies_server_signature',
      'sep10.verifies_home_domain',
      'sep10.refuses_wrong_network',
      'sep45.verifies_contract',
      'sep45.verifies_server_signature',
      'sep45.refuses_wrong_network',
    ],
    auth: {
      sep10Probes: ['nonzero_sequence', 'bad_signature', 'wrong_home_domain', 'wrong_network'],
      sep45Probes: ['wrong_contract', 'bad_signature', 'wrong_network'],
    },
  },
];

const BY_ID = new Map(SCENARIOS.map((s) => [s.id, s]));

export function isScenarioId(value: unknown): value is ScenarioId {
  return typeof value === 'string' && BY_ID.has(value as ScenarioId);
}

export function getScenario(id: ScenarioId): Scenario {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`unknown scenario ${id}`);
  return s;
}

export const DEFAULT_SCENARIO: ScenarioId = 'successful_deposit';

/** Limits advertised in SEP-24 /info and enforced on submission. */
export const AMOUNT_LIMITS = { min: '1', max: '10000' } as const;

/** Find the scenario whose magic amount equals `amount` exactly (numerically). */
export function scenarioForAmount(amount: string | undefined): Scenario | undefined {
  if (!amount) return undefined;
  const norm = normaliseAmount(amount);
  if (norm === undefined) return undefined;
  return SCENARIOS.find(
    (s) => s.magicAmount !== undefined && normaliseAmount(s.magicAmount) === norm,
  );
}

function normaliseAmount(amount: string): string | undefined {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!m) return undefined;
  const int = (m[1] ?? '0').replace(/^0+(?=\d)/, '');
  const frac = (m[2] ?? '').replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

export interface SessionScenarioConfig {
  /** Active scenario for the session. */
  scenario: ScenarioId;
  /** Multiplier applied to every scenario delay (0.05 makes a run 20x faster). */
  timeScale: number;
}

export const DEFAULT_CONFIG: SessionScenarioConfig = { scenario: DEFAULT_SCENARIO, timeScale: 1 };

/**
 * Pick the scenario for one transaction: a magic amount wins, then the session's active scenario.
 * Session-wide scenarios that do not shape transfers (transport, auth) leave transfers successful.
 */
/**
 * The scenario for one transfer: its magic amount, else the session's scenario. A scenario that
 * does not apply to this kind of transfer (for example successful_deposit for a withdrawal, or
 * wrong_memo for a deposit) gives way to the kind's plain success scenario, so the transaction
 * and its report name what actually drives it.
 */
export function resolveTransferScenario(
  config: SessionScenarioConfig,
  amount?: string,
  kind?: 'deposit' | 'withdrawal',
): Scenario {
  const chosen = scenarioForAmount(amount) ?? getScenario(config.scenario);
  if (!kind || chosen.appliesTo.includes(kind)) return chosen;
  return getScenario(kind === 'deposit' ? 'successful_deposit' : 'successful_withdrawal');
}

/** Base timings for the transfer processor, in milliseconds, before timeScale is applied. */
export const TIMINGS = {
  fiatArrives: 8_000,
  anchorProcessing: 4_000,
  external: 6_000,
  stuck: 90_000,
  hold: 20_000,
  userActionWindow: 60_000,
  popupAbandonWindow: 45_000,
  incompleteWindow: 30 * 60_000,
} as const;

export function scaled(ms: number, config: Pick<SessionScenarioConfig, 'timeScale'>): number {
  return Math.max(0, Math.round(ms * config.timeScale));
}
