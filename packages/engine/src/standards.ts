/** Links into the SEP documents, pinned to the versions recorded in docs/SEP_COVERAGE.md. */
const BASE = 'https://github.com/stellar/stellar-protocol/blob/master/ecosystem';

export interface StandardRef {
  sep: string;
  section: string;
  url: string;
}

function ref(sep: number, section: string, anchor: string): StandardRef {
  const n = String(sep).padStart(4, '0');
  return { sep: `SEP-${sep}`, section, url: `${BASE}/sep-${n}.md#${anchor}` };
}

export const STANDARD = {
  sep1Toml: ref(1, 'Stellar Info File', 'specification'),
  sep10Challenge: ref(10, 'Challenge', 'challenge'),
  sep10Token: ref(10, 'Token', 'token'),
  sep10Verification: ref(10, 'Verification', 'verification'),
  sep10Passphrase: ref(10, 'A convention for signatures', 'a-convention-for-signatures'),
  sep45Abstract: ref(45, 'Abstract (client verification steps)', 'abstract'),
  sep45Challenge: ref(45, 'Challenge', 'challenge'),
  sep45Passphrase: ref(45, 'A convention for signatures', 'a-convention-for-signatures'),
  sep12Customer: ref(12, 'Customer GET', 'customer-get'),
  sep12Statuses: ref(12, 'Customer statuses', 'customer-statuses'),
  sep24Info: ref(24, 'Info', 'info'),
  sep24Interactive: ref(
    24,
    'Interactive customer information needed',
    'interactive-customer-information-needed',
  ),
  sep24Withdraw: ref(
    24,
    'Guidance for wallets: completing an interactive withdrawal',
    'guidance-for-wallets-completing-an-interactive-withdrawal',
  ),
  sep24Deposit: ref(
    24,
    'Guidance for wallets: completing an interactive deposit',
    'guidance-for-wallets-completing-an-interactive-deposit',
  ),
  sep24Transaction: ref(24, 'Single Historical Transaction', 'single-historical-transaction'),
  sep24Statuses: ref(24, 'Transaction History (status)', 'transaction-history'),
  sep24Refunds: ref(24, 'Refunds Object Schema', 'refunds-object-schema'),
  sep24Error: ref(24, 'Error', 'error'),
  sep24NoAccount: ref(24, 'Stellar account does not exist', 'stellar-account-does-not-exist'),
  sep24NoTrust: ref(
    24,
    "Stellar account doesn't trust asset",
    'stellar-account-doesnt-trust-asset',
  ),
  sep24Auth: ref(24, 'Authentication', 'authentication'),
  sep24Popup: ref(
    24,
    'Guidance for anchors: closing the interactive popup',
    'guidance-for-anchors-closing-the-interactive-popup',
  ),
  sep38Quote: ref(38, 'POST Quote', 'post-quote'),
  sep38Formulas: ref(38, 'Price Formulas', 'price-formulas'),
  rfc9110RetryAfter: {
    sep: 'RFC 9110',
    section: 'Retry-After',
    url: 'https://www.rfc-editor.org/rfc/rfc9110#field.retry-after',
  },
} satisfies Record<string, StandardRef>;
