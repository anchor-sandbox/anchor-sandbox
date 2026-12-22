# AnchorSandbox GitHub Action

Runs your wallet's tests against AnchorSandbox, a fake SEP anchor that misbehaves on purpose,
then grades what the wallet did and fails the step on the rules you choose. Stellar testnet
only, unaudited. Reports are written as JSON, HTML and JUnit XML, and a summary table is added
to the job summary.

```yaml
- uses: actions/setup-node@v4
  with:
    node-version: 22
- uses: <owner>/anchor-sandbox/action@v0
  with:
    command: npm test
    fail-on: sep10.verifies_server_signature,sep24.withdraw_exact_memo_and_account
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: anchor-sandbox-report
    path: anchor-sandbox-report
```

Replace `<owner>` with the GitHub organisation that hosts this repository.

## Inputs

| Input               | Default                 | Meaning                                                                                                                                    |
| ------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `command`           | (required)              | Runs your wallet's tests. Gets `ANCHOR_SANDBOX_URL`, `ANCHOR_SANDBOX_HOME_DOMAIN`, `ANCHOR_SANDBOX_CONTROL_URL` and `ANCHOR_SANDBOX_MODE`. |
| `offline`           | `true`                  | `false` settles on Stellar testnet (funds keys with Friendbot).                                                                            |
| `scenario`          | `successful_deposit`    | Scenario at start; tests can switch it with `PUT /control/scenario`.                                                                       |
| `time-scale`        | `1`                     | Multiplies scenario delays.                                                                                                                |
| `fail-on`           | empty                   | Rule ids that fail the step. Empty: any failed rule. `none`: never.                                                                        |
| `port`              | `8000`                  | Port the sandbox listens on.                                                                                                               |
| `report-dir`        | `anchor-sandbox-report` | Output directory.                                                                                                                          |
| `working-directory` | `.`                     | Where `command` runs.                                                                                                                      |
| `package`           | `anchor-sandbox@0.1.0`  | npm spec or a local tarball of the CLI.                                                                                                    |

The step fails when your command fails, or when a selected rule fails. Rules that need a
scenario your tests did not run are reported as "not tested", never as failures.
