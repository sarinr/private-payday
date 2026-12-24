# Evidence

Every claim in the README and the docs, with the test or command that checks it and, where there is one, a Stellar testnet transaction. Numbers are measured, with their date. Transactions are on Stellar testnet (protocol 30); links go to stellar.expert.

## Payments

| Claim | Test or command | Transaction |
|---|---|---|
| A payment one unit short of the agreed salary fails on chain with error 20, visible in the transaction's diagnostic events | `pnpm demo` (its last worker); `contracts/vault`: `err_20_payment_does_not_match_agreement`, `exact_pay_accepted_under_and_over_rejected` | [803a7765…](https://stellar.expert/explorer/testnet/tx/803a776574b7af44ee15308647cca5b018f8da2ba92a210421e3ae7b21f945e5) |
| The match check and the real proof verification run in the same transaction (`settle → confidential_transfer → verify_proof`) | `pnpm run smoke:testnet`, call trace in `deployments/testnet-demo.smoke.json` | [3fbab20f…](https://stellar.expert/explorer/testnet/tx/3fbab20fb44a5080e76515a3a4d171e813d35bbc1c608062fdd95998c3960e83) |
| A settle with a real proof used 109,383,270 CPU instructions and 8,069,748 bytes of memory (23 Dec 2026) | `deployments/testnet-demo.smoke.json` | [3fbab20f…](https://stellar.expert/explorer/testnet/tx/3fbab20fb44a5080e76515a3a4d171e813d35bbc1c608062fdd95998c3960e83) |
| A run is funded with exactly the sum of the hidden salaries | `inv_05_funded_run_received_exact_sum`, `err_17_funding_mismatch` | [fund run](https://stellar.expert/explorer/testnet/tx/fa3cdb2eb760ce982b6518e827854abccdb1d3d6b166eaf481f517636c0b763a) |
| The contract builds the roster; a run is `Settled` only when every item is paid | `inv_04_roster_is_exactly_the_active_agreements`, `inv_03_run_settled_iff_every_item_settled` | [open run](https://stellar.expert/explorer/testnet/tx/43bdfe1df8bd55248e30055ba9148ac840ff554a8baaea7880a70830c5bcb962) |
| The "Try to cheat" underpayment fails on chain with error 20 | `pnpm run cheat:testnet` (submits it once); `deployments/testnet-demo.cheat.json` | [3a2aef10…](https://stellar.expert/explorer/testnet/tx/3a2aef10242fb04f6859afc32021e803b5c1a8390cf1a3ddb6bf8af47d5ae90e) |

## Company creation

| Claim | Test or command | Transaction |
|---|---|---|
| Two `create_company` calls built against the same ledger state conflict: the later one fails on chain with a storage error for the auditor registry key outside its footprint | 5 calls at once without retry (23 Dec 2026): 1 created, 4 failed | [7fdd7154…](https://stellar.expert/explorer/testnet/tx/7fdd71541e0bd7b1cfb62a17cbd60b5f0c6590ef8c75a9361d9c490d5989165d) (failed) |
| `create_company` retries only a final counter conflict, with the same vault address and a footprint covering the next 8 ids, up to 3 attempts; any other failure is not retried | `pnpm --filter @payday/core test` (create-company) | |
| Five companies created at once were all created, with distinct auditor ids: the first on its first attempt, the other four on their second (three runs, 23 Dec 2026) | `pnpm run companies:testnet`; `deployments/testnet-demo.companies-at-once.json` | [cb496c5d…](https://stellar.expert/explorer/testnet/tx/cb496c5dd31c77b13c3f2d505cc0b685b1df9db87353ae55395c41b1cc4d19fe) (first attempt), [ea2a1118…](https://stellar.expert/explorer/testnet/tx/ea2a1118723a4e274f1157f607c1954641ecdbea3abb51a9cabde6d9257aae60) (second attempt) |
| A failed attempt cost 0.0103 XLM; a creation cost 0.0650 XLM on its first attempt and 0.0662 XLM on a retry (23 Dec 2026) | `fee_charged` of the transactions on the left | as above |

## Withdrawal

| Claim | Test or command | Transaction |
|---|---|---|
| A worker's balances are rebuilt from token events through payments, a merge, a partial and a full withdrawal, and match the SDK's own openings | `pnpm --filter @payday/core test` (withdraw) | |
| A paid worker withdrew 1,000 PTD (after a merge) and then the remaining 1,500 PTD with real proofs; their public PTD balance rose by exactly those amounts and the confidential balance ended at 0 (23 Dec 2026) | `pnpm run withdraw:testnet`; `deployments/testnet-demo.withdraw.json` | [merge](https://stellar.expert/explorer/testnet/tx/422470585d8cc73ef42fca8e1e4bbc35a543665a60cc1535d97bc1fed83a612e), [partial](https://stellar.expert/explorer/testnet/tx/69c9b8ffc82ed235d22acae639380c194f57521e32bc71292d9e84ba2f64ed9c), [rest](https://stellar.expert/explorer/testnet/tx/99260a2f4cf289e079f3fbeefe38abf442a134786cededac2bc2d9c9b858cbba) |
| In the web app a worker withdraws part of their pay after a warning that the amount becomes public | `e2e/guest.spec.ts` | |

## Contracts

| Claim | Test or command |
|---|---|
| Every error code is tested | `cargo test -p payday-vault err_` (22 tests) |
| Every invariant INV-1 to INV-10 is tested | `cargo test -p payday-vault inv_` (10 tests) |
| Random sequences of every vault function keep INV-1 to INV-9 and match an independent model | `cargo test -p payday-vault property` (24 seeds × 80 steps by default; `PROP_SEEDS=200 PROP_STEPS=150` for more) |
| The first run uses the earliest active start period; cancel only until `pay_by`; `reopened` counts re-openings; `r_sum` is stored | `first_run_must_use_earliest_active_start`, `cancel_after_pay_by_fails_but_late_funding_works`, `reopened_counts_reopenings_of_a_period`, `run_stores_r_sum_after_funding` |
| Settle and reclaim work after the vault's and the token's storage entries expire and are restored | `cargo test -p payday-vault expiry` (the local host restores expired entries on access; it cannot show the archive or restore fees) |
| With 25 agreements no operation uses more than 70% of a testnet per-transaction limit | `cargo test -p payday-factory cost_max_roster` (local metering of the compiled vault: `open_run` 18.8M CPU, `fund_run` 51.3M) |
| The factory deploys the vault at the predicted address, binds the salt to the employer, and opens the vault's account once | `cargo test -p payday-factory` |
| Rust and TypeScript agree on commitments, match results and funding | `cargo test -p payday-vault fixtures`; `pnpm --filter @payday/core test` (both read `fixtures/crypto.json`) |
| The committed wasm is what the contract sources build to, and what is deployed | `sh scripts/check-wasm.sh --rebuilt` after `sh scripts/build-contracts.sh`; `pnpm check:wasm`; `pnpm demo` checks the code on testnet |
| No tracked scratch file and no local home or temporary-folder path | `sh scripts/check-repo.sh` (runs in `ci`; the patterns are in the script) |
| Contract unit tests use a stub verifier | `contracts/vault/src/test/mod.rs` (`StubVerifier`) |

## Deployment

| Claim | Transaction |
|---|---|
| The verifier's six verification keys are OpenZeppelin v0.8.0's (sha256-checked before registration) | [transfer key](https://stellar.expert/explorer/testnet/tx/b768775c32e379e4223adecedb0323dda7275ef1c132362f27167634e6d96bb8), [register key](https://stellar.expert/explorer/testnet/tx/0f38bdffe5fb18c641a3e204f236291b41c5ace7202dc3fc7f792d203a98555a) |
| Nobody can change the verification keys: the deployer's `manager` role was revoked and the admin renounced | [revoke](https://stellar.expert/explorer/testnet/tx/2b36de113b5819dee588d4d3d3f1368403e62675cefc24dca1f6f988357b3852), [renounce](https://stellar.expert/explorer/testnet/tx/e1d20ae75e009e17326e86a180b656b1416749b2192844077a7f835ff736ce97); check 2 of `pnpm verify` reads it back |
| Only the factory can register auditor keys | [grant to factory](https://stellar.expert/explorer/testnet/tx/2ceef56910d437da3d926c4149f5d7d4785cb97dd041f0e30a45f4c7fbab3ec0), [revoke deployer](https://stellar.expert/explorer/testnet/tx/fb09222286766db7ad1caad4c5651ea2eeaa9880d45bdf37646c229157f5773a), [renounce admin](https://stellar.expert/explorer/testnet/tx/dd07a263ac25af668211e545cb300a880a1e702cb7dcb36e8b8920a6aee8c777) |
| Factory and token creation | [factory](https://stellar.expert/explorer/testnet/tx/606d9e992e73851b7f30a40a0d01a31535d870654e2bd64c038fab365564b9ac), [token](https://stellar.expert/explorer/testnet/tx/a4350a04d6cf76e8d0ca14daafbcdfbbb60210f5484053f78d6a3d1aa9d43c1e) |

## Verification and the CLI

| Claim | Test or command |
|---|---|
| The official demo run verifies with all seven checks | `pnpm verify` |
| Verification reports `FAILED` for a wrong delta, a wrong total, a missing roster item and a vault not made by the factory; `INCOMPLETE` for an unfunded or unfinished run; `NO_RUN` (exit 4) for a period with no run | `pnpm --filter @payday/core test` (verify); `pnpm --filter @payday/cli test` |
| Each of 16 reads, made to fail once, gives `VERIFIED`; made to fail always, gives `COULD_NOT_CHECK` (exit 3) and never `FAILED`; made to return "not found", gives the right verdict for that read | `pnpm --filter @payday/core test` (collect) |
| Browser network errors ("Failed to fetch", "NetworkError", "Load failed", "Network Error") and timeouts are retried | `pnpm --filter @payday/core test` (collect) |
| Each check is reported before the verdict | `pnpm --filter @payday/core test` (collect); `e2e/verify.spec.ts` |
| Checking the official run took 1.8 to 1.9 s in four of five Node runs (4.1 s in the fifth) and 2.4 to 3.4 s in Chromium, Firefox and WebKit, against about 11.6 s in Node before the reads ran in parallel (23 Dec 2026, development machine) | `verifyRun` timed in a script; `e2e/verify.spec.ts` prints the browser time |
| Without RPC events, check 6 uses the saved copy ("from saved copy"); without both, the result is `VERIFIED (6 of 7 checks)` | `pnpm test:live` (against the official run, with RPC events hidden) |
| The worker refuses terms with a wrong amount, a wrong blinding value or the wrong key | `pnpm --filter @payday/core test` (terms) |
| A worker decrypts the exact amount of each payment, and the vault's balance can be rebuilt from its events | `pnpm --filter @payday/core test` (wallet) |
| Totals print with the token's unit; 300 s is labelled a demo setting; the reopened count shows when above 0 | `pnpm --filter @payday/cli test` |
| The demo stops when a transaction would pass the fee cap, and fits at a 242× rent price (measured on testnet on 22 Dec 2026 as the price of the fee probe) | `pnpm --filter @payday/cli test` (demo preflight) |
| A full demo spent 0.61 to 1.16 XLM and took 2 min 18 s to 3 min 23 s (ten runs on macOS and Ubuntu, 23 and 24 Dec 2026; testnet fees change during the day) | `pnpm demo` prints the fees per account |
| The README's `@payday/core` example runs | `pnpm --filter @payday/core test` (example) |
| pnpm 9.15.9 and 10.20.0 stop with `ERR_PNPM_UNSUPPORTED_ENGINE` and the required version; pnpm 11.0.0 switches itself to 12.3.4 and installs without changing the lockfile (23 Dec 2026) | `npx pnpm@<version> install` in a fresh clone, with an empty `PNPM_HOME` |

## Platforms

| Claim | Run |
|---|---|
| On Ubuntu 24.04 (GitHub Actions, no caches) `pnpm install && pnpm demo` ends in `VERIFIED`: 2 min 30 s wall time, peak memory 392 MiB, and after the redesign 2 min 33 s, 400 MiB, with the browser tests passing (23 Dec 2026) | [testnet-demo](https://github.com/sarinr/private-payday/actions/runs/51295375781), [testnet-demo after the redesign](https://github.com/sarinr/private-payday/actions/runs/51333371947) (`time.txt` in each artifact) |
| On the same runner the contract build, tests, clippy and wasm hash check pass, and the web app's browser tests pass in Chromium, Firefox and WebKit | [contracts](https://github.com/sarinr/private-payday/actions/runs/51295374954), [web](https://github.com/sarinr/private-payday/actions/runs/51295374979), [testnet-demo](https://github.com/sarinr/private-payday/actions/runs/51295375781) |

## Web app

Browser tests run with Playwright against the production build, served with the production headers (`apps/web/scripts/serve-dist.mjs`), and against Stellar testnet: `pnpm --filter @payday/web build && pnpm --filter @payday/web test:e2e`.

| Claim | Test | Chromium | Firefox | WebKit | Phone sizes |
|---|---|---|---|---|---|
| The verify page verifies the official run live, cross-origin isolated, with no console errors | `e2e/verify.spec.ts` | pass | pass | pass | pass (Pixel 7, iPhone 15), no horizontal scroll |
| Try to cheat shows error 20 with a transaction link | `e2e/cheat.spec.ts` | pass | pass | pass | pass (iPhone 15) |
| Two visitors can try to cheat at once | `e2e/cheat.spec.ts` | pass | | | |
| A full guest payroll reaches `VERIFIED`, continues after a reload mid-payroll, and no known test salary or key appears in the console, any URL or the public pages | `e2e/guest.spec.ts` (`GUEST_BROWSERS=firefox,safari` adds engines) | pass | pass | pass | |
| An employer skips the vault key backup; a worker declines; a wallet backup is downloaded, forgotten and loaded | `e2e/guest-extras.spec.ts` | pass | | | |
| A guest setup whose worker registration did not finish says so and finishes it | `e2e/guest-extras.spec.ts` | pass | | | |
| The "Next" note is worked out from the current state: after skipping the backup it says to offer the salaries; for a paid worker it offers withdrawal | `e2e/guest-extras.spec.ts`, `e2e/guest.spec.ts` | pass | | | |
| When workers accept, the employer's data refreshes without pressing Refresh | `e2e/guest.spec.ts` | pass | pass | pass | |
| The steps list and the Pay button show the same paid count | `e2e/guest.spec.ts` | pass | pass | pass | |
| The withdrawal amount starts empty with the button disabled; "Withdraw all" warns that the whole amount becomes public; "Received", "Withdrawn" and "Still hidden" are read from chain and survive a tab switch | `e2e/guest.spec.ts` | pass | pass | pass | |
| Leaving a role tab during accept, fund and pay keeps the action, its progress and the lock (the Employer tab shows "paying n of 3"); the run ends `Settled` with exactly one payment per worker | `e2e/guest.spec.ts` | pass | pass | pass | |
| A worker withdraws part of their pay after a warning that the amount becomes public, and sees the transaction | `e2e/guest.spec.ts` | pass | pass | pass | |
| A period with no run shows "No payroll run" and no failed check | `e2e/verify.spec.ts` | pass | pass | pass | pass (Pixel 7, iPhone 15) |
| All seven checks show at once; the verdict waits for them | `e2e/verify.spec.ts` | pass | pass | pass | pass (Pixel 7, iPhone 15) |
| The proof limits links (footer, How it works) go to OpenZeppelin's "Zero-knowledge setting" section, in a new tab with `rel="noreferrer"` | `e2e/verify.spec.ts` | pass | pass | pass | pass (Pixel 7, iPhone 15) |
| No axe violations (WCAG 2.1 A and AA, contrast included) on the verify, no-run, guest setup, How it works and prover check screens at 1280 and 360 px, and on the employer, worker and auditor screens during a guest payroll; no horizontal scroll at 360 px; keyboard reach; nothing animates with reduced motion | `e2e/a11y.spec.ts`, `e2e/guest.spec.ts` | pass | | | |
| A direct `/verify` link works, and again after a reload, cross-origin isolated | `e2e/verify.spec.ts` | pass | pass | pass | pass (Pixel 7, iPhone 15) |
| No page reports a Content-Security-Policy violation | every spec (`e2e/fixtures.ts`) | pass | pass | pass | pass |
| Proving works with threads when isolated and with one thread when not, and the prover setup file loads under `require-corp` | `e2e/prover.spec.ts` (`EXPECT_ISOLATED=false` with `NO_ISOLATION=1` for one thread) | pass | pass | pass | |

### Live site

https://private-payday.pages.dev, deployed from a clean checkout of commit `96a929a` on 24 Dec 2026. Every page, `/verify/...` link, script and wasm file is served with `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp` and the Content-Security-Policy in `apps/web/public/_headers` (no `unsafe-inline`, no `data:` images, `object-src 'none'`); the served HTML is byte-identical to the build, with nothing added by the host. `/verify/<official vault>/202601` shows "No payroll run" and all seven rows on screen, at 1280 and 360 px.

`BASE_URL=https://private-payday.pages.dev GUEST_BROWSERS=firefox,safari pnpm --filter @payday/web exec playwright test`: Chromium 25 passed, Firefox 10, WebKit 9 passed and 1 failed (the guest test never left the setup screen: after the click on "Create test wallets" nothing started and no error showed; the same test then passed 2 of 2 times alone), Pixel 7 9, iPhone 15 8. 0 prover worker restarts. On the live site, during this parallel run, the official run verified in 2.5 to 3.2 s; the version before the redesign took 13.1 to 13.2 s in Chromium.

Proving on the live site during the same parallel run, registration (with prover download) then payment: Chromium (8 threads) 5.1 s, 1.7 s; Firefox (8 threads) 7.1 s, 2.1 s; WebKit (4 threads) 5.5 s, 1.7 s.

### Local build

With the prover limited to 4 threads in WebKit, 5 guest payrolls in WebKit, 4 at a time (`GUEST_BROWSERS=safari playwright test e2e/guest.spec.ts --project=safari --repeat-each=5 --workers=4`, 24 Dec 2026): 5 passed, no page crash, 0 prover worker restarts. Before the limit, the WebKit page crashed while proving in 2 full parallel test runs.

In a full parallel run of all browser tests on the production build (24 Dec 2026), the Firefox guest payroll logged 1 prover worker restart and still ended `VERIFIED`, in 6.8 minutes instead of about 3.5.

Twenty guest payrolls in a row in Chromium on the production build (`playwright test e2e/guest.spec.ts --project=chrome --repeat-each=20 --workers=1`, 23 Dec 2026): 20 passed, 3.1 to 3.7 minutes each, 0 prover worker crashes and 0 restarts (the guest test counts the "prover worker restarted" console lines).

Proving time in the browser, measured on 23 December 2026 on the development machine (macOS), registration proof (including loading the prover) then payment proof:

| Engine | Isolated, 8 threads | Not isolated, 1 thread |
|---|---|---|
| Chromium | 1.54 s, 1.12 s | 1.82 s, 1.86 s |
| Firefox | 1.52 s, 1.15 s | 1.83 s, 2.01 s |
| WebKit | 1.35 s, 0.96 s | 1.68 s, 1.94 s |

