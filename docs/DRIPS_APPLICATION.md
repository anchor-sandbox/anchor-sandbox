# Drips Wave application: AnchorSandbox

## Project

AnchorSandbox is a fake Stellar anchor for wallet developers. It runs locally or in CI, settles
on testnet in its own SBX asset, misbehaves on purpose in 25 scenarios, and grades how the
wallet copes against 19 rules tied to SEP sections, with HTML, JSON and JUnit reports. It
covers SEP-1, 10, 45 (contract accounts), 12, 24 and 38, passes all 71 of SDF's
stellar-anchor-tests checks for SEP-1, 10, 12 and 24, and has been run end to end on testnet
with G... and C... wallets. Testnet only, unaudited, MIT licensed.

## Planned issues

We have written 18 starter issues, each with context, current behaviour, what done looks like,
files to read, how to test it and a complexity rating (6 High, 12 Medium). The High ones extend
what wallets can be tested against: SEP-6 programmatic transfers, SEP-31 cross-border payments,
recording and replaying a session, a scenario editor in the browser, claimable balance deposits
and a passkey smart wallet in the test wallet. The Medium ones make AnchorSandbox easier to
adopt and read: Flutter, Kotlin and React Native example wallets, a mobile money style hosted
page (labelled fake), language support in hosted pages, comparing two reports, a README badge,
HAR export, a load test with published limits, more SEP-12 field types, a Helm chart and plain
language status explanations in the inspector. Each issue can be done and reviewed on its own,
and the existing test suites (unit, end to end, live testnet and SDF's anchor-tests) let a
reviewer check the result.

## Previous participation

To be filled in by the maintainer.

## Supporting links

Every link must exist when submitted.

1. Repository: https://github.com/anchor-sandbox/anchor-sandbox
2. Hosted demo: https://anchor-sandbox.onrender.com/inspector
3. README with testnet deployment and a real transaction: https://github.com/anchor-sandbox/anchor-sandbox#readme
4. Testnet deployment record: https://github.com/anchor-sandbox/anchor-sandbox/blob/main/deployments/testnet.json
5. SEP coverage and SDF anchor-tests results: https://github.com/anchor-sandbox/anchor-sandbox/blob/main/docs/SEP_COVERAGE.md
6. Architecture: https://github.com/anchor-sandbox/anchor-sandbox/blob/main/docs/ARCHITECTURE.md
7. Decisions: https://github.com/anchor-sandbox/anchor-sandbox/blob/main/docs/DECISIONS.md
8. Starter issues: https://github.com/anchor-sandbox/anchor-sandbox/issues
9. Web auth contract on testnet: https://stellar.expert/explorer/testnet/contract/CD34UOJLQ7B7LBLJDHZMEMDPTAVNCUYHOVZAG3M2FVMUBMDC7K5TXTKC
10. A SEP-45 contract account paying a SEP-24 withdrawal on testnet: https://stellar.expert/explorer/testnet/tx/9fdf61913f9a8d6b8697984850d09fcdd2520eafbe668c6676b6f0245d6564e1
