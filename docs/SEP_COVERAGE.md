# SEP coverage

What AnchorSandbox implements, which versions it follows, and what SDF's independent test
suite says about it. Everything here runs today; what is missing is listed at the end.

| SEP                                                                                     | Version | Implemented                                                                                                                                                                                                                                                                            | Not implemented                                                                         |
| --------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [SEP-1](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0001.md)  | 2.7.0   | `stellar.toml` with `NETWORK_PASSPHRASE`, `SIGNING_KEY`, `WEB_AUTH_ENDPOINT`, `WEB_AUTH_FOR_CONTRACTS_ENDPOINT`, `WEB_AUTH_CONTRACT_ID`, `KYC_SERVER`, `TRANSFER_SERVER_SEP0024`, `ANCHOR_QUOTE_SERVER`, the SBX currency and documentation                                            | Organisation and principal sections (a sandbox has none)                                |
| [SEP-10](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md) | 3.4.1   | Challenges for G... and M... accounts, memos, `client_domain` with signature checks, accounts that do not exist yet, multisig with thresholds, JSON and form bodies                                                                                                                    | Nothing known                                                                           |
| [SEP-45](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0045.md) | 0.1.1   | Challenges for C... contract accounts through the deployed web auth contract, simulated by the server; `client_domain`                                                                                                                                                                 | Offline mode (it needs a contract on testnet)                                           |
| [SEP-12](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0012.md) | 1.15.0  | `GET`, `PUT` and `DELETE /customer`, memos per customer, statuses `NEEDS_INFO`, `PROCESSING`, `ACCEPTED`, `REJECTED`, status callbacks with signatures, uploaded files                                                                                                                 | Field types beyond `string`, `number`, `date` and `binary` (starter issue 16)           |
| [SEP-24](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0024.md) | 3.8.0   | `/info`, interactive deposit and withdrawal, hosted pages with popup, `postMessage` and signed URL callbacks, `/transaction` by `id`, `stellar_transaction_id` and `external_transaction_id`, `/transactions` with filters, every status, refunds, `more_info_url`, quotes from SEP-38 | `lang` on hosted pages (starter issue 10), claimable balance deposits (starter issue 8) |
| [SEP-38](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0038.md) | 2.5.1   | `/info`, `/prices`, `/price`, firm quotes with expiry for the `sep24` context, SBX against fake USD                                                                                                                                                                                    | The `sep6` and `sep31` contexts                                                         |

SEP-6 and SEP-31 are not implemented (starter issues 1 and 2).

## SDF stellar-anchor-tests

[`@stellar/anchor-tests`](https://www.npmjs.com/package/@stellar/anchor-tests) 0.6.22 was run
on 2026-12-22 against a local sandbox in testnet mode, in the `successful_deposit` scenario. The
complete output is in [anchor-tests/](anchor-tests).

| SEPs          | Result                                                                    |
| ------------- | ------------------------------------------------------------------------- |
| 1, 10, 12, 24 | **71 passed, 0 failed**                                                   |
| 38            | 9 passed (6 SEP-38 checks and 3 SEP-1 and SEP-10 prerequisites), 9 failed |

To repeat the first run, start a sandbox (`pnpm dev --port 4700`), create the four SEP-24
transactions the tool's optional checks look up (a completed deposit and withdrawal paid on
testnet, a pending deposit and a withdrawal waiting for payment), put them in a config file as
the tool's README describes, then:

```bash
npx @stellar/anchor-tests@0.6.22 --home-domain http://localhost:4700 --asset-code SBX --seps 1 10 12 24 --sep-config sep-config.json
```

Without the optional transactions in the config, 65 checks pass and 6 are skipped.

The run found two real problems, both now fixed: `more_info_url` pointed at a page that did not
exist, and the 403 for a missing token had no `error` field, which SEP-12 and SEP-38 require.

### Why 9 SEP-38 checks fail

The tool accepts only `sep6` or `sep31` as the quote context. AnchorSandbox quotes only for
`sep24`, because SEP-24 is the only transfer protocol it implements, and it refuses other
contexts with a 400 that says so. This causes 8 of the 9 failures: 2 requests are refused for
their context, and 6 checks are then skipped because they depend on those requests or on a
quote that was never created.

The ninth, "GET /prices: specifying delivery method is optional", sends both `sell_asset` and
`buy_asset` to `/prices`. SEP-38 2.5.1 says that when `sell_asset` is given, `buy_asset` must
not be, so AnchorSandbox answers 400. AnchorSandbox follows the standard here.

| Check                                                   | Result | Reason                                                                   |
| ------------------------------------------------------- | ------ | ------------------------------------------------------------------------ |
| TOML Tests: has an ANCHOR_QUOTE_SERVER attribute        | pass   |                                                                          |
| GET /info: returns a valid info response                | pass   |                                                                          |
| GET /prices: returns a valid response                   | pass   |                                                                          |
| GET /prices: allows off-chain assets as 'sell_asset'    | pass   |                                                                          |
| GET /prices: specifying delivery method is optional     | fail   | Sends `sell_asset` and `buy_asset` together, which SEP-38 2.5.1 forbids  |
| GET /price: returns a valid response with               | fail   | Context `sep31` refused with 400 (AnchorSandbox quotes for `sep24` only) |
| GET /price: returned amounts are calculated correctly   | fail   | Skipped: depends on a check that failed                                  |
| GET /price: accepts the 'buy_amount' parameter with     | fail   | Skipped: depends on a check that failed                                  |
| GET /price: specifying delivery method is optional with | fail   | Skipped: depends on a check that failed                                  |
| POST /quote: requires SEP-10 authentication             | pass   |                                                                          |
| POST /quote: returns a valid response                   | fail   | Context `sep31` refused with 400 (AnchorSandbox quotes for `sep24` only) |
| POST /quote: quote amounts are correctly calculated     | fail   | Skipped: depends on a check that failed                                  |
| GET /quote: requires SEP-10 authentication              | fail   | Skipped: needs a quote created with context `sep31`                      |
| GET /quote: can fetch an existing quote                 | fail   | Skipped: depends on a check that failed                                  |
| GET /quote: returns a 404 for unknown quote IDs         | pass   |                                                                          |
