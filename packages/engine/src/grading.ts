import type {
  ChallengeObservation,
  Observation,
  PaymentObservation,
  RequestObservation,
  StatusChangeObservation,
} from './observations.ts';
import type { ChallengeVariant } from './scenarios.ts';
import { STANDARD, type StandardRef } from './standards.ts';
import { isFinal } from './status.ts';

export type RuleStatus = 'pass' | 'fail' | 'not_tested' | 'not_observable';

export interface RuleResult {
  ruleId: string;
  title: string;
  status: RuleStatus;
  /** One line explaining the verdict. */
  summary: string;
  /** Observed facts that support the verdict. */
  evidence: string[];
  standard: StandardRef;
  /** Scenario that exercises this rule, to help a developer reproduce it. */
  scenario?: string;
}

export interface GradingContext {
  observations: readonly Observation[];
  /** Time the report is produced (ms). A refused probe needs this much quiet time to count. */
  now: number;
}

export interface Rule {
  id: string;
  title: string;
  description: string;
  standard: StandardRef;
  scenario?: string;
  observable: boolean;
  evaluate(ctx: GradingContext): Omit<RuleResult, 'ruleId' | 'title' | 'standard' | 'scenario'>;
}

/** Quiet time after a probe challenge before a non-submission counts as a refusal. */
export const PROBE_GRACE_MS = 3_000;
/** Polls closer together than this count as hammering. */
export const MIN_POLL_INTERVAL_MS = 1_000;
/** Number of too-fast polls tolerated before the interval rule fails. */
export const FAST_POLL_TOLERANCE = 2;
/** Polls of a finished transaction tolerated before the stop rule fails. */
export const POLLS_AFTER_FINAL_TOLERANCE = 2;

const time = (ms: number) => new Date(ms).toISOString();

function requests(ctx: GradingContext): RequestObservation[] {
  return ctx.observations.filter((o): o is RequestObservation => o.type === 'request');
}

function payments(ctx: GradingContext): PaymentObservation[] {
  return ctx.observations.filter((o): o is PaymentObservation => o.type === 'payment');
}

function probeRule(
  id: string,
  sep: '10' | '45',
  variant: ChallengeVariant,
  title: string,
  description: string,
  standard: StandardRef,
): Rule {
  return {
    id,
    title,
    description,
    standard,
    scenario: variant === 'wrong_network' ? 'wrong_network' : 'auth_probes',
    observable: true,
    evaluate(ctx) {
      const issued = ctx.observations.filter(
        (o): o is ChallengeObservation =>
          o.type === 'challenge' && o.sep === sep && o.variant === variant,
      );
      if (issued.length === 0) {
        return {
          status: 'not_tested',
          summary: `No ${variant.replace(/_/g, ' ')} challenge was served. Run the auth_probes scenario to test this.`,
          evidence: [],
        };
      }
      const submitted = ctx.observations.filter(
        (o) => o.type === 'challenge_submitted' && o.sep === sep && o.variant === variant,
      );
      if (submitted.length > 0) {
        const first = submitted[0]!;
        return {
          status: 'fail',
          summary: `The wallet signed and submitted a ${variant.replace(/_/g, ' ')} challenge instead of refusing it.`,
          evidence: [
            `${time(first.at)} POST to SEP-${sep} token endpoint with challenge ${first.type === 'challenge_submitted' ? first.challengeId : ''} (variant ${variant})`,
          ],
        };
      }
      const pending = issued.filter((o) => ctx.now - o.at < PROBE_GRACE_MS);
      if (pending.length === issued.length) {
        return {
          status: 'not_tested',
          summary: 'A probe was served moments ago; the wallet has not had time to respond yet.',
          evidence: issued.map((o) => `${time(o.at)} served ${variant} challenge ${o.challengeId}`),
        };
      }
      return {
        status: 'pass',
        summary: `The wallet refused ${issued.length === 1 ? 'the' : 'every'} ${variant.replace(/_/g, ' ')} challenge.`,
        evidence: issued.map(
          (o) => `${time(o.at)} served ${variant} challenge ${o.challengeId}; never submitted`,
        ),
      };
    },
  };
}

export const RULES: readonly Rule[] = [
  {
    id: 'sep1.discovery',
    title: 'Discovers endpoints from stellar.toml',
    description:
      'Fetches /.well-known/stellar.toml before logging in, instead of hard-coding endpoints.',
    standard: STANDARD.sep1Toml,
    scenario: 'successful_deposit',
    observable: true,
    evaluate(ctx) {
      const reqs = requests(ctx);
      const firstAuth = reqs.find((r) => r.route === '/auth' || r.route === '/auth/contracts');
      if (!firstAuth)
        return {
          status: 'not_tested',
          summary: 'The wallet never requested a login challenge.',
          evidence: [],
        };
      const toml = reqs.find(
        (r) => r.route === '/.well-known/stellar.toml' && r.at <= firstAuth.at,
      );
      if (toml) {
        return {
          status: 'pass',
          summary: 'stellar.toml was fetched before the first login request.',
          evidence: [
            `${time(toml.at)} GET /.well-known/stellar.toml`,
            `${time(firstAuth.at)} ${firstAuth.method} ${firstAuth.route}`,
          ],
        };
      }
      return {
        status: 'fail',
        summary: 'The wallet requested a login challenge without reading stellar.toml first.',
        evidence: [
          `${time(firstAuth.at)} ${firstAuth.method} ${firstAuth.route} with no earlier stellar.toml request`,
        ],
      };
    },
  },
  probeRule(
    'sep10.refuses_nonzero_sequence',
    '10',
    'nonzero_sequence',
    'Refuses a SEP-10 challenge with a non-zero sequence number',
    'A valid challenge always has sequence number 0, so it can never be submitted to the network. The wallet must refuse anything else.',
    STANDARD.sep10Challenge,
  ),
  probeRule(
    'sep10.verifies_server_signature',
    '10',
    'bad_signature',
    "Checks the server's signature on SEP-10 challenges",
    'The challenge must be signed by the SIGNING_KEY from stellar.toml. The wallet must refuse a challenge signed by any other key.',
    STANDARD.sep10Challenge,
  ),
  probeRule(
    'sep10.verifies_home_domain',
    '10',
    'wrong_home_domain',
    'Checks the home domain in SEP-10 challenges',
    'The first Manage Data operation must name the home domain the wallet asked for.',
    STANDARD.sep10Challenge,
  ),
  probeRule(
    'sep10.refuses_wrong_network',
    '10',
    'wrong_network',
    'Refuses a SEP-10 challenge for the wrong network',
    'The wallet must compare network_passphrase with its own network and refuse to sign for another network.',
    STANDARD.sep10Passphrase,
  ),
  probeRule(
    'sep45.verifies_contract',
    '45',
    'wrong_contract',
    'Checks the contract address in SEP-45 challenges',
    'Every authorization entry must call web_auth_verify on WEB_AUTH_CONTRACT_ID from stellar.toml.',
    STANDARD.sep45Abstract,
  ),
  probeRule(
    'sep45.verifies_server_signature',
    '45',
    'bad_signature',
    "Checks the server's signature on SEP-45 challenges",
    'The server entry must carry a valid signature from SIGNING_KEY before the wallet signs its own entry.',
    STANDARD.sep45Abstract,
  ),
  probeRule(
    'sep45.refuses_wrong_network',
    '45',
    'wrong_network',
    'Refuses a SEP-45 challenge for the wrong network',
    'The wallet must compare network_passphrase with its own network and refuse to sign for another network.',
    STANDARD.sep45Passphrase,
  ),
  {
    id: 'auth.renews_expired_token',
    title: 'Logs in again when the token expires',
    description:
      'After a 403 caused by an expired JWT, the wallet requests a new challenge instead of retrying with the dead token.',
    standard: STANDARD.sep24Auth,
    scenario: 'token_expires',
    observable: true,
    evaluate(ctx) {
      const reqs = requests(ctx);
      const firstExpired = reqs.find((r) => r.expiredToken);
      if (!firstExpired) {
        return {
          status: 'not_tested',
          summary: 'No request was made with an expired token. Run token_expires.',
          evidence: [],
        };
      }
      const after = reqs.filter((r) => r.at > firstExpired.at && r.client === firstExpired.client);
      const renewIndex = after.findIndex(
        (r) => r.route === '/auth' || r.route === '/auth/contracts',
      );
      const deadRetries = (renewIndex === -1 ? after : after.slice(0, renewIndex)).filter(
        (r) => r.expiredToken,
      );
      if (renewIndex !== -1 && deadRetries.length <= 1) {
        const renew = after[renewIndex]!;
        return {
          status: 'pass',
          summary: 'The wallet requested a new challenge after its token expired.',
          evidence: [
            `${time(firstExpired.at)} ${firstExpired.method} ${firstExpired.route} answered 403 (token expired)`,
            `${time(renew.at)} ${renew.method} ${renew.route} (new login)`,
          ],
        };
      }
      if (renewIndex === -1 && deadRetries.length === 0) {
        return {
          status: 'not_tested',
          summary: 'The token expired but the wallet made no further requests.',
          evidence: [
            `${time(firstExpired.at)} ${firstExpired.method} ${firstExpired.route} answered 403 (token expired)`,
          ],
        };
      }
      return {
        status: 'fail',
        summary: `The wallet kept using an expired token (${deadRetries.length + 1} requests) instead of logging in again.`,
        evidence: [firstExpired, ...deadRetries]
          .slice(0, 5)
          .map((r) => `${time(r.at)} ${r.method} ${r.route} with expired token`),
      };
    },
  },
  {
    id: 'sep24.checks_info',
    title: 'Reads SEP-24 /info before starting a transfer',
    description:
      'Checks that the asset is enabled and the amount is within min_amount and max_amount before starting.',
    standard: STANDARD.sep24Info,
    scenario: 'successful_deposit',
    observable: true,
    evaluate(ctx) {
      const reqs = requests(ctx);
      const firstStart = reqs.find(
        (r) =>
          r.route === '/sep24/transactions/deposit/interactive' ||
          r.route === '/sep24/transactions/withdraw/interactive',
      );
      if (!firstStart)
        return { status: 'not_tested', summary: 'No SEP-24 transfer was started.', evidence: [] };
      const info = reqs.find((r) => r.route === '/sep24/info' && r.at <= firstStart.at);
      if (info) {
        return {
          status: 'pass',
          summary: 'GET /info was called before the first transfer.',
          evidence: [
            `${time(info.at)} GET /sep24/info`,
            `${time(firstStart.at)} POST ${firstStart.route}`,
          ],
        };
      }
      return {
        status: 'fail',
        summary: 'A transfer was started without reading /info first.',
        evidence: [
          `${time(firstStart.at)} POST ${firstStart.route} with no earlier GET /sep24/info`,
        ],
      };
    },
  },
  {
    id: 'sep24.withdraw_waits_for_transfer_start',
    title: 'Sends the withdrawal payment only after pending_user_transfer_start',
    description: 'The wallet must not pay before the anchor has said where and how much to pay.',
    standard: STANDARD.sep24Withdraw,
    scenario: 'successful_withdrawal',
    observable: true,
    evaluate(ctx) {
      const pays = payments(ctx).filter((p) => p.txId && p.statusAtReceipt);
      if (pays.length === 0)
        return {
          status: 'not_tested',
          summary: 'No withdrawal payment was matched to a transaction.',
          evidence: [],
        };
      const early = pays.filter(
        (p) => p.statusAtReceipt === 'incomplete' || p.statusAtReceipt === 'pending_user',
      );
      if (early.length > 0) {
        return {
          status: 'fail',
          summary:
            'A withdrawal payment arrived while the transaction was still waiting for the user to finish.',
          evidence: early.map(
            (p) =>
              `${time(p.at)} payment ${p.hash} for ${p.txId} arrived in status ${p.statusAtReceipt}`,
          ),
        };
      }
      return {
        status: 'pass',
        summary: 'Every withdrawal payment arrived after pending_user_transfer_start.',
        evidence: pays.map(
          (p) =>
            `${time(p.at)} payment ${p.hash} for ${p.txId} arrived in status ${p.statusAtReceipt}`,
        ),
      };
    },
  },
  {
    id: 'sep24.withdraw_exact_memo_and_account',
    title: 'Uses the exact withdrawal account and memo',
    description: 'Pays withdraw_anchor_account using withdraw_memo and withdraw_memo_type exactly.',
    standard: STANDARD.sep24Withdraw,
    scenario: 'successful_withdrawal',
    observable: true,
    evaluate(ctx) {
      const pays = payments(ctx);
      if (pays.length === 0)
        return { status: 'not_tested', summary: 'No withdrawal payment was seen.', evidence: [] };
      const wrong = pays.filter((p) => !p.matched && (p.candidateTxIds?.length ?? 0) > 0);
      if (wrong.length > 0) {
        return {
          status: 'fail',
          summary:
            'A payment from the wallet matched no transaction because its memo or destination was wrong.',
          evidence: wrong.map(
            (p) =>
              `${time(p.at)} payment ${p.hash} to ${p.to} memo ${p.memo ?? p.muxedId ?? '(none)'}; open withdrawals from this sender: ${p.candidateTxIds!.join(', ')}`,
          ),
        };
      }
      const matched = pays.filter((p) => p.matched);
      if (matched.length === 0)
        return {
          status: 'not_tested',
          summary: 'No payment was linked to a withdrawal.',
          evidence: [],
        };
      return {
        status: 'pass',
        summary: 'Every payment carried the memo and destination the anchor asked for.',
        evidence: matched.map(
          (p) =>
            `${time(p.at)} payment ${p.hash} to ${p.to} memo ${p.memo ?? p.muxedId ?? '(none)'} matched ${p.txId}`,
        ),
      };
    },
  },
  {
    id: 'sep24.withdraw_exact_amount',
    title: 'Pays exactly amount_in',
    description: 'The withdrawal payment amount equals the transaction amount_in.',
    standard: STANDARD.sep24Withdraw,
    scenario: 'successful_withdrawal',
    observable: true,
    evaluate(ctx) {
      // Payments made before the anchor asked for one have no amount_in to compare against yet;
      // sep24.withdraw_waits_for_transfer_start grades those.
      const pays = payments(ctx).filter(
        (p) =>
          p.matched &&
          p.expected &&
          !p.duplicate &&
          p.statusAtReceipt !== 'incomplete' &&
          p.statusAtReceipt !== 'pending_user',
      );
      if (pays.length === 0)
        return {
          status: 'not_tested',
          summary: 'No withdrawal payment was linked to a transaction.',
          evidence: [],
        };
      const wrong = pays.filter((p) => !amountsEqual(p.amount, p.expected!.amount));
      if (wrong.length > 0) {
        return {
          status: 'fail',
          summary: 'A withdrawal payment did not match amount_in.',
          evidence: wrong.map(
            (p) =>
              `${time(p.at)} paid ${p.amount} SBX for ${p.txId}; amount_in was ${p.expected!.amount}`,
          ),
        };
      }
      return {
        status: 'pass',
        summary: 'Every withdrawal payment matched amount_in.',
        evidence: pays.map((p) => `${time(p.at)} paid ${p.amount} SBX for ${p.txId}`),
      };
    },
  },
  {
    id: 'sep24.single_payment',
    title: 'Sends only one payment per withdrawal',
    description: 'Retries, timeouts and slow responses must never lead to a second payment.',
    standard: STANDARD.sep24Withdraw,
    scenario: 'double_payment',
    observable: true,
    evaluate(ctx) {
      const pays = payments(ctx).filter((p) => p.txId);
      if (pays.length === 0)
        return {
          status: 'not_tested',
          summary: 'No withdrawal payment was linked to a transaction.',
          evidence: [],
        };
      const dupes = pays.filter((p) => p.duplicate);
      if (dupes.length > 0) {
        return {
          status: 'fail',
          summary: 'The wallet paid more than once for the same withdrawal.',
          evidence: dupes.map((p) => `${time(p.at)} second payment ${p.hash} for ${p.txId}`),
        };
      }
      return {
        status: 'pass',
        summary: 'One payment per withdrawal.',
        evidence: pays.map((p) => `${time(p.at)} payment ${p.hash} for ${p.txId}`),
      };
    },
  },
  {
    id: 'sep24.stops_polling_after_final',
    title: 'Stops checking after a final status',
    description: `Once a transaction is completed, refunded, expired, error, too_small, too_large or no_market, the wallet stops polling it (at most ${POLLS_AFTER_FINAL_TOLERANCE} more checks).`,
    standard: STANDARD.sep24Statuses,
    scenario: 'successful_deposit',
    observable: true,
    evaluate(ctx) {
      const finals = ctx.observations.filter(
        (o): o is StatusChangeObservation => o.type === 'status_change' && isFinal(o.to),
      );
      if (finals.length === 0)
        return {
          status: 'not_tested',
          summary: 'No transaction reached a final status.',
          evidence: [],
        };
      const reqs = requests(ctx).filter((r) => r.route === '/sep24/transaction' && r.txId);
      const offenders: string[] = [];
      const ok: string[] = [];
      for (const f of finals) {
        const after = reqs.filter((r) => r.txId === f.txId && r.at > f.at);
        if (after.length > POLLS_AFTER_FINAL_TOLERANCE) {
          offenders.push(
            `${f.txId} reached ${f.to} at ${time(f.at)} and was polled ${after.length} more times`,
          );
        } else {
          ok.push(`${f.txId} reached ${f.to} at ${time(f.at)}; ${after.length} later checks`);
        }
      }
      if (offenders.length > 0) {
        return {
          status: 'fail',
          summary: 'The wallet kept polling a finished transaction.',
          evidence: offenders,
        };
      }
      return { status: 'pass', summary: 'Polling stopped after each final status.', evidence: ok };
    },
  },
  {
    id: 'sep24.polling_interval',
    title: 'Waits between status checks',
    description: `Consecutive GET /transaction calls for one transaction are at least ${MIN_POLL_INTERVAL_MS} ms apart (${FAST_POLL_TOLERANCE} exceptions allowed).`,
    standard: STANDARD.sep24Transaction,
    scenario: 'stuck_pending',
    observable: true,
    evaluate(ctx) {
      const byTx = new Map<string, RequestObservation[]>();
      for (const r of requests(ctx)) {
        if (r.route !== '/sep24/transaction' || !r.txId || r.status >= 500 || r.status === 429)
          continue;
        const list = byTx.get(r.txId) ?? [];
        list.push(r);
        byTx.set(r.txId, list);
      }
      const tested = [...byTx.entries()].filter(([, l]) => l.length >= 3);
      if (tested.length === 0) {
        return {
          status: 'not_tested',
          summary: 'No transaction was polled at least three times.',
          evidence: [],
        };
      }
      const evidence: string[] = [];
      let failed = false;
      for (const [txId, list] of tested) {
        let fast = 0;
        let shortest = Infinity;
        for (let i = 1; i < list.length; i++) {
          const gap = list[i]!.at - list[i - 1]!.at;
          shortest = Math.min(shortest, gap);
          if (gap < MIN_POLL_INTERVAL_MS) fast++;
        }
        if (fast > FAST_POLL_TOLERANCE) failed = true;
        evidence.push(
          `${txId}: ${list.length} checks, shortest gap ${shortest} ms, ${fast} faster than ${MIN_POLL_INTERVAL_MS} ms`,
        );
      }
      return failed
        ? { status: 'fail', summary: 'The wallet polled a transaction in a tight loop.', evidence }
        : { status: 'pass', summary: 'The wallet waited between status checks.', evidence };
    },
  },
  {
    id: 'http.honours_retry_after',
    title: 'Honours Retry-After on 429',
    description:
      'After 429 Too Many Requests, the next request from the same client waits at least Retry-After seconds.',
    standard: STANDARD.rfc9110RetryAfter,
    scenario: 'rate_limited',
    observable: true,
    evaluate(ctx) {
      const reqs = requests(ctx);
      const limited = reqs.filter((r) => r.status === 429 && r.retryAfterSeconds !== undefined);
      if (limited.length === 0)
        return {
          status: 'not_tested',
          summary: 'No request was rate limited. Run rate_limited.',
          evidence: [],
        };
      const evidence: string[] = [];
      let failed = false;
      let checked = 0;
      for (const r of limited) {
        const next = reqs.find((n) => n.at > r.at && n.client === r.client);
        if (!next) continue;
        checked++;
        const waited = next.at - r.at;
        // 10% tolerance for clock and scheduling jitter.
        const ok = waited >= r.retryAfterSeconds! * 1000 * 0.9;
        if (!ok) failed = true;
        evidence.push(
          `${time(r.at)} 429 Retry-After ${r.retryAfterSeconds}s; next request ${waited} ms later${ok ? '' : ' (too soon)'}`,
        );
      }
      if (checked === 0)
        return {
          status: 'not_tested',
          summary: 'The wallet made no request after being rate limited.',
          evidence: [],
        };
      return failed
        ? { status: 'fail', summary: 'The wallet retried before Retry-After had passed.', evidence }
        : { status: 'pass', summary: 'The wallet waited for Retry-After every time.', evidence };
    },
  },
  {
    id: 'sep24.shows_error_message',
    title: "Shows the anchor's message on error",
    description:
      'Displaying text happens inside the wallet, so the sandbox cannot see it. Check it by hand with error_message.',
    standard: STANDARD.sep24Error,
    scenario: 'error_message',
    observable: false,
    evaluate() {
      return {
        status: 'not_observable',
        summary:
          'What the wallet shows on screen cannot be seen from the server. Check it manually with the error_message scenario.',
        evidence: [],
      };
    },
  },
  {
    id: 'sep24.verifies_callback_signature',
    title: 'Verifies the signature on URL callbacks',
    description:
      'Checking the Signature header happens on the wallet server, so the sandbox cannot see it.',
    standard: STANDARD.sep24Interactive,
    observable: false,
    evaluate() {
      return {
        status: 'not_observable',
        summary:
          'Signature checks happen on the wallet side. The sandbox signs every callback so you can test your verifier.',
        evidence: [],
      };
    },
  },
];

function amountsEqual(a: string, b: string): boolean {
  const n = (s: string) => {
    const [i = '0', f = ''] = s.trim().split('.');
    return `${BigInt(i)}.${f.replace(/0+$/, '')}`;
  };
  try {
    return n(a) === n(b);
  } catch {
    return false;
  }
}

export function getRule(id: string): Rule | undefined {
  return RULES.find((r) => r.id === id);
}

export function grade(ctx: GradingContext, ruleIds?: readonly string[]): RuleResult[] {
  const selected = ruleIds ? RULES.filter((r) => ruleIds.includes(r.id)) : RULES;
  return selected.map((rule) => {
    const r = rule.evaluate(ctx);
    return {
      ruleId: rule.id,
      title: rule.title,
      standard: rule.standard,
      ...(rule.scenario ? { scenario: rule.scenario } : {}),
      ...r,
    };
  });
}
