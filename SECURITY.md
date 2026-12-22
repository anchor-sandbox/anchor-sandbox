# Security

AnchorSandbox is a testing tool for Stellar **testnet**. It is **unaudited** and must never
hold real value. It refuses to start with any network passphrase other than testnet's, and
there is no option to change that.

## Reporting a vulnerability

Report it privately with GitHub's private vulnerability reporting: the repository's Security
tab, then "Report a vulnerability". Do not open a public issue. Include the version or commit,
how to reproduce it, and what an attacker gains.

We aim to acknowledge a report within 5 working days and to agree a fix and disclosure date
with you.

## What counts

In scope:

- Anything that lets AnchorSandbox reach the public network or move non-testnet assets.
- On the hosted demo: reading or changing another visitor's session, bypassing the rate limit
  or the cap on SBX given out, getting the server to call private network addresses (SSRF)
  through callbacks or client domains, or getting it to run code.
- The web auth contract accepting an authorization it should refuse.
- Secrets leaking into logs, reports, the event stream or the web app.

Out of scope:

- The scenarios: AnchorSandbox misbehaves on purpose (bad SEP-10 challenges, wrong networks,
  malformed responses, errors). Those are features.
- Loss of testnet funds, and testnet being reset.
- Denial of service through volume against a self-hosted instance.

## Status

| Item                         | Status                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audit                        | None. Unaudited.                                                                                                                                                                                        |
| Network                      | Stellar testnet only, enforced at start-up and against what the RPC server reports.                                                                                                                     |
| Customer data                | Fake by design. The hosted demo prefills it and warns people not to enter real details.                                                                                                                 |
| Hosted demo sessions         | Private per visitor, deleted with all their data 24 hours after last use.                                                                                                                               |
| Callbacks and client domains | Private, link-local and reserved addresses are blocked, checked on the address DNS returns. Loopback is allowed only when the sandbox itself runs on localhost, so local wallets can receive callbacks. |
| Secrets                      | Testnet keys live in the data directory or host environment variables, never in git.                                                                                                                    |
