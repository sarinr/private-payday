# Evidence

Every claim in the README and the docs, with the test or command that checks it and, where there is one, a Stellar testnet transaction. Numbers are measured, with their date. Transactions are on Stellar testnet (protocol 30); links go to stellar.expert.

## Official runs

| Claim | Test or command | Transaction |
|---|---|---|
| Test dollars, the official run (27 Dec 2026): five workers join with their own auditor keys; a payment one unit short fails on chain with error 20; the employer prepares and signs payday, and the employer and vault keys are dropped; an unrelated account uploads, checks and, on payday, pays all five; `VERIFIED`, 7 of 7, in 2 min 57 s for 1.82 XLM in fees | `pnpm exec tsx scripts/official-run.ts`; `pnpm verify` | [create company](https://stellar.expert/explorer/testnet/tx/ed020e5ac6e747be396c143e39565d516a16e05b6d2d4ac7b53499c530e324b6), [offers](https://stellar.expert/explorer/testnet/tx/0c722678b22e4acd848d52f5e674374df4925ea263c93c47268e23d9682f4a7b), [fund](https://stellar.expert/explorer/testnet/tx/dc66ee2e84fb19e9dafa51ff65c4538709bf7bec1774ee9178d10a4b4c940f46), [refused underpayment](https://stellar.expert/explorer/testnet/tx/10fa22531558fd444625345e2d6910307e5184c2c9b0f27daccab215177b89b5), [employer signs](https://stellar.expert/explorer/testnet/tx/5e6698e99a693ae552069ab6f3f8355865942425952a4c0cb3fe198b5c339ccd), [upload](https://stellar.expert/explorer/testnet/tx/ef9cf3c40600803da665eaf980595b6ace1ca3b7fb166bafd9bd71b1ba240127), [pay 1–3](https://stellar.expert/explorer/testnet/tx/f2d2554a71ab3cd41b1a5db4d7704c32d05c93238100833f082416999755cc15), [pay 4–5](https://stellar.expert/explorer/testnet/tx/b047f040f9bc5b754332d44609d448fc06ab467c39d93db199276e8913dbe4d8) |
| Circle testnet USDC, two months on the current contracts (27 Dec 2026): December 2026 funded from Stellar (10.00), worker 1 ended their agreement, worker 4 joined, January 2027's roster built by the contract was agreements 2, 3 and 4, funded from Base Sepolia over CCTP (8.75 delivered for a burn of 8.751138 with a fast fee of 0.001138); worker 2 withdrew 1.00; both months `VERIFIED`, 7 of 7 | `EVM_KEY_FILE=… pnpm exec tsx scripts/circle-run.ts`; `pnpm verify CD76L4SNM33UPUO7WRZ2GATW2S4LJGZ4QX6ZN5DOPDROWEVJ32XPA44F 202612` and `202701` | [fund December](https://stellar.expert/explorer/testnet/tx/0810c4dc59c7019268900b97286f8feebcc0a02951adebeabf6a4e519695504f), [end agreement](https://stellar.expert/explorer/testnet/tx/eec3b9268e18f0b6a679a64cfd9d4165fb1c5d1aa7badd037cf1bb97479ea9a4), [open January](https://stellar.expert/explorer/testnet/tx/a697abd737d12e74e4467e1f44d6cb71a1510470b3d992b665785a03312b1f01), [commit](https://stellar.expert/explorer/testnet/tx/f133fad2a70ed41dbce70cffe2f2167f6881244bd7393d6d9015848ab2437e22), [burn](https://sepolia.basescan.org/tx/0xa41251bbc1d76953bd943c8dd6c31a4581491dfa57bc577291c1736e9ff2274f), [delivery](https://stellar.expert/explorer/testnet/tx/c8482b1f51c9d30f0a2f86f20c524f4c5bf2b02e3b089c6a4b92687463f5a15b), [fund January](https://stellar.expert/explorer/testnet/tx/f74b53dff73d96858295f67e25c87485c3bf1b8245d8b79da9bbd6fba0d6b3e7), [withdrawal](https://stellar.expert/explorer/testnet/tx/4278139bf4530b011e9c3641c75a2bd6920665cee0368187f6968126dbf7200d) |
| The "Try to underpay someone" target on the current contracts: worker A paid, worker B pending; the saved underpayment for B fails on chain with error 20 (27 Dec 2026) | `pnpm exec tsx scripts/cheat-run.ts`; `deployments/testnet-demo-v02.cheat.json`; `e2e/cheat.spec.ts` | [test submission](https://stellar.expert/explorer/testnet/tx/3e4d58b278ff0a3ba331acea62891afd77005f1d2961f850b20b3c382e0bda04) |
| Check 6 works from the saved event copies after RPC drops the events | `pnpm test:live`: every official run, test dollars and Circle testnet USDC, current and earlier, is `VERIFIED` live and again with RPC returning no events, check 6 from `deployments/runs` (27 Dec 2026: 29 passed) | |

## Payments

| Claim | Test or command | Transaction |
|---|---|---|
| A payment one unit short of the agreed salary fails on chain with error 20, visible in the transaction's diagnostic events | `pnpm demo` (its last worker); `contracts/vault`: `err_20_payment_does_not_match_agreement`, `exact_pay_accepted_under_and_over_rejected` | [6614f103…](https://stellar.expert/explorer/testnet/tx/6614f103580b033ddeb11106d6b349d2555f6167cb60a505275740aeb60eb4ba) |
| The match check and the real proof verification run in the same transaction (`settle → confidential_transfer → verify_proof`) | `pnpm run smoke:testnet`, call trace in `deployments/testnet-demo.smoke.json` | [759375d6…](https://stellar.expert/explorer/testnet/tx/759375d6035d91e5ec3fddb19c02db8cd1d0c11fe229817c8c093a82b0eac24a) |
| A settle with a real proof used 109,425,495 CPU instructions and 8,106,704 bytes of memory (24 Dec 2026) | `deployments/testnet-demo.smoke.json` | [759375d6…](https://stellar.expert/explorer/testnet/tx/759375d6035d91e5ec3fddb19c02db8cd1d0c11fe229817c8c093a82b0eac24a) |
| A run is funded with exactly the total that the hidden salaries add up to | `inv_05_funded_run_received_exact_sum`, `err_17_funding_mismatch` | [fund run](https://stellar.expert/explorer/testnet/tx/c71deed5619eee1b47aae966068932e35ed3fe09e356a8e64f52c6fb57472352) |
| Limit: a negative salary lets a month be funded with less than is owed (a total of 1 opens 100 and −99), and lets a later month pay out an earlier month's money | `contracts/vault/src/test/negative.rs`: `negative_salary_funds_a_month_with_less_than_is_owed`, `negative_salary_lets_a_later_month_pay_out_an_earlier_months_money` | |
| A plan with a negative salary can't be armed: every amount the token can pay fails the match check, and the token's real transfer circuit refuses a negative one | `negative_salary_can_never_be_in_an_armed_plan`; `packages/core/test/negative.test.ts` | |
| Two offers to one worker never share a blinding value: after a decline, after a failed transaction, or for a rehired worker. Agreements made with v0.3.0 still open | `apps/web/test/blinds.test.ts` | |
| Money that strangers send to a vault, before funding, after it or between two months, does not stop the employer from opening its balance. On testnet (31 Dec 2026), a vault got a stranger's private transfer and deposit before funding and another transfer after it: both workers were paid exactly their salaries and the month is `VERIFIED` | `packages/core/test/vault-state.test.ts`; `pnpm exec tsx scripts/stranger-testnet.ts` | [stranger's transfer](https://stellar.expert/explorer/testnet/tx/bdfe3210d175acb1a8fa7119e8658893848a705224d6972ba4b98090fd8303d3), [paid](https://stellar.expert/explorer/testnet/tx/451f3e2eb18c79ffdc2314105ef99dbaa4970a184ff290efdfffb6425e82acaa) |
| A run paid before the days RPC keeps is checked from its saved copy, not reported as "could not check" (31 Dec 2026: the runs of 23 and 24 December are `VERIFIED`) | `packages/core/test/answers.test.ts`, `pnpm test:live` | |
| A stranger's transfer older than RPC keeps: read on an earlier visit, the month is locked and paid; never read, the page stops before anything is locked and says why; a read error is said to be one; a slow read never undoes a newer state | `apps/web/test/vault-watch.test.ts`, `packages/core/test/vault-state.test.ts` | |
| A tab closed after the payday plan is signed: another tab finishes it, another browser replaces it, and an armed plan is never discarded. What is kept holds no salary, key or `r_a` | `apps/web/test/plan-recovery.test.ts` | |
| The contract builds the roster; a run is `Settled` only when every item is paid | `inv_04_roster_is_exactly_the_active_agreements`, `inv_03_run_settled_iff_every_item_settled` | [open run](https://stellar.expert/explorer/testnet/tx/56cdbc9d91e7e16bd9427f53378fbca1b27176de776db4074b55cde9ff1a4c78) |
| The "Try to cheat" underpayment fails on chain with error 20 | `pnpm run cheat:testnet` (submits it once); `deployments/testnet-demo.cheat.json` | [a66e96f0…](https://stellar.expert/explorer/testnet/tx/a66e96f0941175669468f056c5bc257d77af85cdc1cfeb8ea1b15d94e1dafdba) |

## Company creation

| Claim | Test or command | Transaction |
|---|---|---|
| Two `create_company` calls built against the same ledger state conflict: the later one fails on chain with a storage error for the auditor registry key outside its footprint | 5 calls at once without retry (23 Dec 2026): 1 created, 4 failed | [7fdd7154…](https://stellar.expert/explorer/testnet/tx/7fdd71541e0bd7b1cfb62a17cbd60b5f0c6590ef8c75a9361d9c490d5989165d) (failed) |
| `create_company` retries only a final counter conflict, with the same vault address and a footprint covering the next 8 ids, up to 3 attempts; any other failure is not retried | `pnpm --filter @payday/core test` (create-company) | |
| Five companies created at once were all created, with distinct auditor ids: the first on its first attempt, the other four on their second (24 Dec 2026, after the redeploy; three earlier runs on 23 Dec had the same pattern) | `pnpm run companies:testnet`; `deployments/testnet-demo.companies-at-once.json` | [94c327ef…](https://stellar.expert/explorer/testnet/tx/94c327ef63a9cc47aef3c65eb78d3077d3f0cd2522b6c2efe7798f8e0ecbf18e) (first attempt), [97769e0c…](https://stellar.expert/explorer/testnet/tx/97769e0c890e844d94abf93149c0b89b1b61d146d6626f167a62f8bf2aacd445) (second attempt) |
| A failed attempt cost 0.0103 XLM (23 Dec 2026, previous deployment); a creation cost 0.0521 XLM on its first attempt and 0.0532 XLM on a retry (24 Dec 2026) | `fee_charged` of the transactions in the two rows above | as above |

## Withdrawal

| Claim | Test or command | Transaction |
|---|---|---|
| A worker's balances are rebuilt from token events through payments, a merge, a partial and a full withdrawal, and match the SDK's own openings | `pnpm --filter @payday/core test` (withdraw) | |
| A paid worker withdrew 1,000 PTD (after a merge) and then the remaining 1,500 PTD with real proofs; their public PTD balance rose by exactly those amounts and the confidential balance ended at 0 (24 Dec 2026) | `pnpm run withdraw:testnet`; `deployments/testnet-demo.withdraw.json` | [merge](https://stellar.expert/explorer/testnet/tx/facb57bbfbba9c4e3b4d5c617db6fb6f0a8a60093fd9c7066973ff230664a3b1), [partial](https://stellar.expert/explorer/testnet/tx/b586bc771f0b14c3b5cc730549129d5b51b01e25430ed2cfd417aec4a222fcbf), [rest](https://stellar.expert/explorer/testnet/tx/721f1d591aa6005abb29f3b5cfdb52ca317ed7c01ec6ae7c9d967169dc363776) |
| In the web app a worker withdraws part of their pay after a warning that the amount becomes public | `e2e/full/wallet.spec.ts`, `e2e/full/temporary.spec.ts` | |

## Browser tests now

Since 30 December 2026, every push runs unit tests and a few quick browser tests in desktop Chrome. Whole payrolls and the other browsers run by hand before a merge to main (`.github/workflows/full.yml`), and one payroll with temporary accounts runs every day (`testnet-demo.yml`).

| Claim | Test |
|---|---|
| Home and the check page verify the official run live; a month with no run and an unreachable RPC are never "failed" | `e2e/quick/check.spec.ts` |
| Old links go to the demo or the wallet's dashboard; payrolls from earlier versions are explained and kept | `e2e/quick/old-links.spec.ts`, `apps/web/test/area.test.ts` |
| Connecting asks for no key message; a reload keeps the wallet; switching or disconnecting leaves nothing of the old account | `e2e/quick/connect.spec.ts`, `apps/web/test/accounts.test.ts` |
| A wallet that is locked, or on an account that has not approved this site, is noticed without a refresh and without a popup; switching back goes on | `e2e/quick/connect.spec.ts`, `apps/web/test/wallet-watch.test.ts` |
| A month that closed with someone unpaid says how many were paid | `apps/web/test/dashboard.test.ts` |
| Employer, employee, auditor and demo pages open with the right content for a guest and for a wallet; a read error is never "no company" | `e2e/quick/dashboards.spec.ts`, `apps/web/test/roles.test.ts` |
| An auditor file opens with the right password and key only, holds no spending key, and changed or missing payments are not shown as paid | `apps/web/test/access-file.test.ts` |
| A Circle USDC company's worker gets USDC, not test dollars, and can prove each paid month | `apps/web/test/months.test.ts` |
| No axe violations and no sideways scroll on the main screens at 1280 and 360 px | `e2e/quick/a11y.spec.ts` |
| A full payroll with a wallet: two declined offers and "Offer again" with other amounts, with reloads in between, the salaries typed again in another browser, a tab closed after payday is signed and finished from a new one, payday, salary proof, withdrawal, and an auditor who sees the same total | `e2e/full/wallet.spec.ts`, by hand |
| A signed payday whose payments are lost with the browser is discarded, prepared again and paid. When payday has passed, it is discarded and the month is paid the ordinary way until it is `VERIFIED` | `e2e/full/wallet.spec.ts`, by hand |
| The default payday is always one the contract accepts, also on the last day of a month and for a month that is over | `apps/web/test/payday.test.ts` |
| A company search that fails runs once, and its error stays until the person tries again | `e2e/quick/connect.spec.ts` |
| A read error is never shown as "not found", "new", "refused" or "nothing was sent", in the pages, the CLI's vault lookup and the MCP server | `packages/core/test/answers.test.ts`, `apps/web/test/answers.test.ts`, `packages/mcp/test/run.ts` |
| A transfer from another chain: a reverted, declined, sped-up or cancelled burn, a higher fee, a slow or broken answer from Circle, another month, and transfers started with v0.3.0 | `apps/web/test/crosschain.test.ts`, `packages/core/test/cctp.test.ts` (fake chains, and the log of a real burn) |
| A real transfer of 1 USDC from Base Sepolia with a reload at every point: one burn, funded once (31 Dec 2026, [burn](https://sepolia.basescan.org/tx/0x9db94b6c3745535bb5fd5512ac7e17a36042cb24a882bc49ef4a1ead6f09172f), [delivery](https://stellar.expert/explorer/testnet/tx/e3c5557f126ee81316553566fa2fd560f4e3f14368a3670a936dfa17426c8b5e)) | `e2e/manual/crosschain.spec.ts`, by hand |
| A backup file with a wrong label, a missing secret or an extra field changes nothing in the browser | `apps/web/test/backup.test.ts` |
| A full payroll with temporary accounts, with no salary or key in the console or a URL | `e2e/full/temporary.spec.ts`, by hand and daily |
| "Get paid" by a demo company with a temporary account, a reload, a withdrawal, and a new demo after it | `e2e/full/temporary.spec.ts`, by hand and daily |
| The live check, the refused underpayment and the prover in Firefox, WebKit and a phone size | `e2e/full/smoke.spec.ts`, by hand |

## Web app flows, up to 30 December 2026

Results of the larger browser test set that ran until then. The spec files named here are in [tag v0.2.0](https://github.com/sarinr/private-payday/tree/v0.2.0/apps/web/e2e); most no longer run.

| Claim | Test or command | Result |
|---|---|---|
| Five workers can join the same company at once. A join whose signed authorisation names an auditor id another join took first fails on chain with `Error(Auth, InvalidAction)`; it is recognised and retried, up to 8 times with random, growing delays | `pnpm exec tsx scripts/join-race.ts --workers 5 --rounds 3`; `packages/core/test/create-company.test.ts` | Before the fix: 9 of 15 joins failed. After: 15 of 15 joined, on attempts 1 to 6 |
| `pnpm demo` runs in under 5 minutes with real proofs, a refused underpayment, the employer and vault keys dropped, and payment by an unrelated account | `pnpm demo` | 2 min 56 s: code check and company 27 s, joins 35 s, offers and signatures 9 s, open and fund 16 s, refused underpayment 14 s, prepare and sign 15 s, upload and check 27 s, wait for payday 10 s, pay 21 s, verify 3 s. Before: 7 min 34 s (229 s of it waiting for a fixed payday) |
| A temporary-account payroll in the browser goes from start to paid in under 4 minutes | `e2e/payroll.spec.ts`, Chrome | 175 s (before: 337 s). Getting paid with a reload at each step: 226 s in Chrome, 236 s in Firefox |
| Page loads and main button presses shift the layout by at most 0.02, counting shifts right after a click | `e2e/layout.spec.ts`, `e2e/payroll.spec.ts`, Chrome desktop and phone | 56 measured loads and presses, highest 0.0095 (phone: Start in Get paid, Make temporary accounts), then 0.0088 (phone: a month with no run); every desktop value 0.0077 or less. Phone Chrome first failed at 0.0218 when My pay replaced the offer; the two now share one fixed-height area |
| A reload at every point of a cross-chain transfer burns once and funds once: before the burn (after the approval), right after the burn, while Circle confirms, and after the money arrived | `e2e/crosschain.spec.ts` with the throwaway Base Sepolia wallet | Vault `CDOBBARVHKY4A7F2TWWVS3OCX27VLAH5UDZS7RGAPQ4SCSV3S532S2OB`; one [burn](https://sepolia.basescan.org/tx/0xe9110a62c305bfe02f3f39132755ee6dafe68ca4fac0a2e16726928f7a8ce804) of 1.000131 Circle testnet USDC, one [delivery](https://stellar.expert/explorer/testnet/tx/4f08e09fe51493843796c375425c101afad28a99013dd95498e4fbf2f2472c42), funded once |
| A reload right after a private send or a withdrawal is signed sends it once: the page finds a send that went through, and waits for the deadline of one that was never sent, then lets the person send it again | `e2e/payroll.spec.ts`, Chrome and Firefox | Passed |
| Invited workers sign and decline, with a wallet and with a temporary account, one wallet with browser storage throwing on every write; withdraw and send privately; no error after any confirmed transaction; a reload at every employer step | `e2e/wallet.spec.ts` (test-only wallet build), Chrome | Passed, 8.4 minutes |
| After a reload the saved wallet shows at once with no popup; a locked wallet is reported with a next step; disconnect clears it | `e2e/wallet.spec.ts` | Passed |
| "Get paid" with a wallet continues the demo company after a reload at every step | `e2e/wallet.spec.ts`, Chrome | Passed, 4.2 minutes. It failed twice in CI before two fixes: a resumed step could reuse an account sequence number (now built again), and a reload while the offers were in flight sent them again (offers are now written down first and adopted from chain) |
| Every flow in Chromium, Firefox and WebKit, at desktop and phone sizes: the temporary-account payroll, get paid, the wallet employer with invited workers (sign, decline, withdraw, send, storage blocked, reloads), wallet get paid, a wallet that can't sign messages, the wrong network, declining, a locked wallet after a reload; plus underpay, check and salary proof | `e2e/payroll.spec.ts`, `e2e/wallet.spec.ts` (`PAYROLL_BROWSERS`, `WALLET_BASE_URL`), `e2e/cheat.spec.ts`, `e2e/verify.spec.ts`, `e2e/proof.spec.ts`, local production builds | Firefox, phone Firefox, WebKit and phone WebKit: payroll 2 of 2 and wallet 6 of 6 each, 26 Dec 2026, with no prover crash. Chrome and phone Chrome: wallet 6 of 6, payroll 2 of 2 (phone after the layout fix above). Public pages in Firefox and WebKit: 50 passed |
| The header never overlaps or scrolls sideways at any width from 320 to 1100 px, in steps of 20, with "Connect wallet", a connected address and "Viewing as Employer", also with a visible scrollbar. Before the fix, "Check" and "Connect wallet" overlapped at 500 px | `e2e/header.spec.ts`, Chromium, Firefox and WebKit (27 Dec 2026) | 12 passed locally. In CI on Linux the connected address first dropped below the brand at 320 px (wider fonts); the smallest sizes now leave 36 px spare in Chromium |
| A temporary account's backup opens its money in a clean browser whose RPC has dropped every earlier event, and a withdrawal works there | `e2e/wallet.spec.ts` (Cy), with `e2e/old-rpc.ts` | Passed in Chrome (27 Dec 2026): 2,500.00 opened from the backup, withdrew 20.00, 2,480.00. Its first run showed "Unknown" after the withdrawal: event reads started 120 ledgers after RPC's oldest ledger, so the withdrawal was never read; reads now start at the oldest ledger |
| After RPC drops old events, a wallet's balance opens from the state the browser kept, and from a backup in a clean browser; with neither, the page says so | `e2e/history.spec.ts` | Passed (26 Dec 2026): opened 4 s after a reload |
| "Get paid" from a fresh start sends exactly one join per visitor, with no failed transaction, and one wallet approval per step | `e2e/getpaid-start.spec.ts --repeat-each 10` | 26 Dec 2026: 10 of 10 with temporary accounts and 10 of 10 with the test wallet locally; 5 of 5 on the preview |
| Two months in a row, with temporary accounts and with a wallet: prepared payday both times, both months 7 of 7, two salaries in My pay | `e2e/payroll.spec.ts`, `e2e/wallet.spec.ts` | Passed in Chromium, Firefox and WebKit, desktop and phone (26 Dec 2026); wallet flows rerun in phone Chrome and phone Firefox on 27 Dec 2026: 12 of 12 passed, both two-month payrolls verified |
| The production build has only the offered wallet modules, no test wallet, no WalletConnect, Ledger, Trezor or HOT, and nothing remote; the CSP allows exactly what the page uses | `pnpm --filter @payday/web check:bundle`, `check:csp` | Pass |
| By hand with Varial on the preview of 0.3.1 (commit 871903d): the wallet's company found, an account switch, a declined offer, "Offer again", signing, locking the money and payday | Varial wallet, by hand | 31 Dec 2026: passed |
| By hand with Varial on the preview (commit 51cd685): a returning employer with a paid month, an account switch in the wallet while the page was open, a new offer that starts in January, a worker's page after refreshes, and a declined request; before that (commit 289c9e6), the whole flow from start to finish with the right account selected | Varial wallet, by hand | 28 Dec 2026: passed |
| A wallet that signs a transaction with another account than the connected one is stopped before anything is sent, with "Your wallet signed with another account. Switch to … and try again."; a key message signed by another account makes no keys and saves nothing; with a wallet that reports its account (Varial), a switch shows while the page is open, and "Use this account" moves to the new account and clears the old one's payroll | `e2e/wallet-switch.spec.ts` (the test wallet keeps the connected address like the Kit, with a separate live account), `apps/web/test/errors.test.ts` | 28 Dec 2026: 4 of 4 in Chrome; 13 of 13 unit checks. The signature check failed in its first unit run: stellar-sdk 17.4 wraps the signature bytes, fixed before any build |
| Transaction results are read as values (`tx_bad_seq`, `tx_too_late`, `tx_bad_auth`), never as text: `tx_bad_seq` builds the transaction again, the others are sent once and explained; a rejected transaction whose fee contains 502, 503, 504 or 429 is not a network failure, while HTTP 429/502/503/504 are retried | `packages/core/test/chain.test.ts`, `apps/web/test/errors.test.ts` | 28 Dec 2026: passed |
| An employer with one paid month comes back in a clean browser with the same wallet: the page opens the next month, shows the worker it found on chain (named there), adds a second worker whose offer says "Starts in January 2027", takes the first salary again, and pays both; both months 7 of 7 | `e2e/wallet-return.spec.ts`, Chrome | 28 Dec 2026: passed, 10.4 minutes. [December](https://v0-2.private-payday.pages.dev/verify/CCP7RFFRCAGD545NTQLLBVT7ZK5OSKPAZZV4Z56IGZDYCBIEUHML3KDH/202612), [January](https://v0-2.private-payday.pages.dev/verify/CCP7RFFRCAGD545NTQLLBVT7ZK5OSKPAZZV4Z56IGZDYCBIEUHML3KDH/202701) |
| Every screen as a returning user in a clean browser with the same wallet: an employer with no workers, with an unanswered offer and with an unfinished month gets the right month and step with every worker that has an agreement; a worker who is waiting, has declined, has an offer, has signed or is paid sees that state with no key message until they press Unlock | `e2e/wallet-returning.spec.ts`, Chrome | 28 Dec 2026: passed, 6.8 minutes. The employer's clean browser asks for the key message twice (finding the company needs the keys; the first time in a browser, the page compares two signatures) |
| Fixed-layout tables never cut a cell or add "...", every 20 px from 320 to 1,400 px | `e2e/tables.spec.ts`, Chrome, Firefox, WebKit | Failed on the earlier CSS ("Paym…", "..." after each hidden salary); passes since 28 Dec 2026. It failed once more in CI on Linux at 320 px (an address 2 px too wide), fixed by widening that column |

## Browser proving

In WebKit (Playwright's Safari engine) the page can crash while proving when several provers run on one machine. Capping the prover at 4 threads made this rarer, not impossible: it happened twice more on 24 Dec 2026, once in a live run with five payrolls proving in parallel and once in the first attempt of the CI testnet-demo run (the rerun passed). On 30 Dec 2026 it crashed in CI once beside another browser and once, in 18 runs, with nothing else running. Twelve runs each with 4 and with 2 threads then passed, so fewer threads are not shown to help. In Firefox the prover once stopped answering; the page restarted it and the payroll finished late. The runs are under [History](#history).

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
| Every function, type, field, enum value, error and event we wrote has a doc in the wasm interface; OpenZeppelin's inherited items are listed and left alone | `pnpm check:contract-docs` (runs in `contracts`; 174 items on 24 Dec 2026; the previous wasm fails with 169 missing) |
| Adding the docs and metadata changed only the interface and metadata: the code section is byte-identical, and the data section differs only in the SDK's spec marker hashes (each is the first 8 bytes of SHA-256 of a spec entry, docs included) | `pnpm exec tsx scripts/compare-wasm.ts <old> <new>` for all four contracts (24 Dec 2026) |
| The vault wasm grew from 27,777 to 45,303 bytes; uploading it was priced at 2.4281 XLM against the 429.5 XLM fee cap (the old code, already on testnet, at 0.0080 XLM) | `pnpm exec tsx scripts/upload-price.ts` (24 Dec 2026) |
| Each wasm has `source_repo`, `home_domain`, `name`, `description` and `binver` metadata | `stellar contract info meta --wasm deployments/wasm/<file>.wasm` |
| CI on Linux rebuilds the four contracts with `scripts/build-contracts.sh` to the committed hashes, then attests each file (one attestation per file) on push to `main` | `contracts` workflow, `attest` job; `gh attestation verify deployments/wasm/<file>.wasm -R sarinr/private-payday` (all four verified, commit `1bfd3d9`) |
| The wasm each deployed contract runs, downloaded from testnet, matches a GitHub attestation from its `source_repo` (SEP-55 steps) | `GITHUB_TOKEN=$(gh auth token) pnpm check:build` (factory, token, official vault, test dollar) |
| Stellar Lab's contract page shows "Verified Build" for the deployed vault ([CC7WD4O3…](https://lab.stellar.org/r/testnet/contract/CC7WD4O3HI44SQBERPQTQB5THPBLACNAAQLI2JBYK3FMMLU7D5ZBXYZE)): its wasm matches a GitHub build attestation from the declared repository. Its transaction dashboard reads Stellar RPC (about 7 days) and opens a network prompt from a direct link, so transaction links stay on Stellar Expert, with Horizon for the key ones | Opened in a clean browser, 28 Dec 2026 |
| Soroban Verifier (57Blocks) rebuilt the same bytes from source for the factory, vault, confidential token and test dollar: it built the v0.2.0 source archive (`git archive` of the tag, SHA-256 `5c9fe31e…c184`, attached to the release) with `--package=<crate>` and the two `--meta` options, and each rebuilt hash equals `deployments/wasm/SHA256SUMS`. Not an audit. Stellar Lab shows "Unverified Source Code" because it doesn't check rebuilds | Dry run first, then a public submission, 28 Dec 2026: [factory](https://results.sv.blocksmith.co/wasms/31f23cfa261b86c43a8131096781026f1a2ca7033bea112163349ad5a93e9736.json), [vault](https://results.sv.blocksmith.co/wasms/84a372e7d3a03af5112b12cbdca11665a98cb917fd4510785ddbd53e1bcc166d.json), [token](https://results.sv.blocksmith.co/wasms/cecc69dc438907b68901a231a31e9672eced74575ed2157895783fb286ca8861.json), [test dollar](https://results.sv.blocksmith.co/wasms/24987b34803177370e20b6badab0c9124857e287b320536d0b761d8f1656ef25.json) |
| Stellar Expert shows the interface docs; it shows no source link, because it records sources only for builds reported to its own validation endpoint, which its docs describe for its own workflow on mainnet | [vault interface](https://lab.stellar.org/r/testnet/contract/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS?filter=interface) (24 Dec 2026) |
| `/.well-known/stellar.toml` follows SEP-1, lists the test dollar's contract and is served with `Access-Control-Allow-Origin: *` for that file only | `apps/web/test/stellar-toml.test.ts` |

## Deployment

| Claim | Transaction |
|---|---|
| The verifier's six verification keys are OpenZeppelin v0.8.0's (sha256-checked before registration) | [transfer key](https://stellar.expert/explorer/testnet/tx/50dac9c53a1117d1cfc7d8af05837058574776b5477791368f6f3899ddc3ae34), [register key](https://stellar.expert/explorer/testnet/tx/095025832d0ac44171c180a95617e4bf1f26a5e09d9d1b3bbebc2cb48acb495f) |
| Nobody can change the verification keys: the deployer's `manager` role was revoked and the admin renounced | [revoke](https://stellar.expert/explorer/testnet/tx/9d004d501cf3b38108507be81190d8d7a54d9340981683e43e0fd0134981c754), [renounce](https://stellar.expert/explorer/testnet/tx/e945016e3d3551eee22e3f0bc317b4a55d4dc691263b065c008c59933fba1ca9); check 2 of `pnpm verify` reads it back |
| Only the factory can register auditor keys | [grant to factory](https://stellar.expert/explorer/testnet/tx/0b086cdb63fef6d34a9c68d0f6ac571e8ad0b1cb09a2570e0464753fb2908470), [revoke deployer](https://stellar.expert/explorer/testnet/tx/7a265057fce7a091ef1e47cbc5503c4e9f1e28114d4137d470da0f8fafb8993e), [renounce admin](https://stellar.expert/explorer/testnet/tx/2e08e952ce6e6254f28f369999324572c719e340ccd9ee2f17cace158847a9ed) |
| Factory and token creation | [factory](https://stellar.expert/explorer/testnet/tx/ce3c6ad674e1125c591a23f598d62d048b4645d6cc6315b95cd68264305dd63d), [token](https://stellar.expert/explorer/testnet/tx/ad6044ab42100b65c278f64f910d599bbbd39b4f83e9456481e55b24f503b3e4) |
| Every storage entry that verification of the official runs and the underpay target reads, in all four deployments (163 entries: contracts, code, runs, agreements, token accounts), was extended on 27 Dec 2026 to at least 60 days, counted at 4 s per ledger: earliest live-until ledger 7,761,765, on or after 25 Feb 2027. Estimated 87.73 testnet XLM. Before, the earliest entry would have expired around 31 Dec 2026 | [extend 100](https://stellar.expert/explorer/testnet/tx/c24fc232fa52b1cc7c39df703233cf922a9bc031e2f879decbc1dadc28867ee1), [extend 63](https://stellar.expert/explorer/testnet/tx/e73205d9acf8f568aaafdad82cd701a3171ec06c4a191dd80aff9cfe3c9457b5), `pnpm keepalive:testnet --days 60 --yes` |
| The demo deployment's 52 storage entries (contracts, code, the official and the cheat runs) were extended to 40 days on 24 Dec 2026, until ledger 7,106,961 (about 2 Feb 2027, at 5 s per ledger): estimated 19.91 XLM, charged 17.31 XLM (testnet) | [keepalive](https://stellar.expert/explorer/testnet/tx/35d79b77b1d653b29ab8ae15915ca9bfa692b2d12a270e2f0758118c387405fc), `pnpm exec tsx scripts/keepalive.ts --days 40` |
| Both deployments' 84 storage entries (the test dollar's and Circle testnet USDC's contracts, code and saved runs) were extended to 40 days on 24 Dec 2026; the Circle testnet USDC contracts and run vault now live until ledger 7,109,481 (about 2 Feb 2027): estimated 0.98 XLM, charged 0.85 XLM (testnet) | [keepalive](https://stellar.expert/explorer/testnet/tx/31ff126cad5ed440d8d4d4d0803493c78c2bd15936d5ee66ff210c4f3bff8010), `pnpm exec tsx scripts/keepalive.ts --days 40` |

## Circle testnet USDC

The rows below up to the issuer flags are the earlier deployment's run (24 Dec 2026); the current run is under [Official runs](#official-runs).

| Claim | Test or command | Transaction |
|---|---|---|
| Circle lists `USDC-GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` for Stellar testnet; its asset contract, derived from code and issuer, is `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`, symbol `USDC`, 7 decimals, not wasm | [Circle's USDC addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) (read 24 Dec 2026); `scripts/deploy.ts --profile testnet-circle` stops on any other address; `pnpm check:build` | |
| The Circle testnet USDC deployment uses the same wasm hashes and no faucet | `sh scripts/check-wasm.sh` checks `deployments/testnet-circle.json`; `pnpm check:build` (factory, token, run vault attested) | [factory](https://stellar.expert/explorer/testnet/tx/9d33bd3143e976c013a3c7d157c56d66959761aab9f02a19a17ad57082b6fc0d) |
| One company paid Circle testnet USDC for 202612 (three workers, 10 in total) and 202701 (8.75 in total); both runs are `VERIFIED` live and from their saved copies with RPC events hidden | `pnpm test:live`; `scripts/circle-run.ts` (24 Dec 2026) | [fund 202612](https://stellar.expert/explorer/testnet/tx/900ab76a6d48e47d1c7f10498164f9db16adb27e4e653f4026b28b88d25d302c), [fund 202701](https://stellar.expert/explorer/testnet/tx/92bf8147d8379aec2bd22b9aea71e351d1d970a7fcdc4fa9c12bacb74bdc6a8e) |
| After worker 1 ended their agreement with 202612 as the last month and worker 4 joined from 202701, the contract's 202701 roster was agreements 2, 3 and 4 | `scripts/circle-run.ts` checks the roster | [end agreement](https://stellar.expert/explorer/testnet/tx/49414b887720b0a5914e5eaa818223506b4f63a0d17947298e33b17797b5d8a2), [open 202701](https://stellar.expert/explorer/testnet/tx/9e4f02328d296adfbbee45881b175757886e97763afb6de39888cd20dcae0d39) |
| A paid worker with no trustline got one, then withdrew 1 Circle testnet USDC: their public balance rose by exactly that, and the hidden balance left is their two salaries minus it | `scripts/circle-run.ts` | [trustline](https://stellar.expert/explorer/testnet/tx/b93c252a3f8ae67b78aced3395236cad7be3d6f458214977d9fe805eeef894cf), [withdrawal](https://stellar.expert/explorer/testnet/tx/2a7ae2c4e7ccd417a488291047105ab8e8280c63e4f22ac9cb1b3779b86ad550) |
| Verification picks the deployment by asking each known factory; a vault from no known factory fails check 1; an unreadable factory gives `COULD_NOT_CHECK` | `packages/core/test/select.test.ts`; `pnpm test:live` | |
| The underlying check accepts only the asset contract of the named code and issuer, and no wasm | `packages/cli/test/run.ts` | |
| Circle's testnet issuer has `auth_revocable` set and neither `auth_clawback_enabled` nor `auth_immutable` | Horizon `accounts/GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` (24 Dec 2026) | |
| The verify pages show Circle testnet USDC amounts, link the two months, and the official page links to them | `e2e/verify.spec.ts` in tag v0.2.0, until 30 Dec 2026 | |

## Salary proof

| Claim | Test or command |
|---|---|
| A worker's proof file is checked against chain data only and gives "Paid" with the worker, company, month and amount; the amount changed by one unit, `r_a` changed, another worker, another agreement, another period, an unpaid item, an unknown factory, a malformed or oversized file, and an RPC failure each give their own result | `packages/core/test/salary-proof.test.ts` (25 tests) |
| The file holds the network, factory, vault, period, agreement id, worker, `v` and `r_a`, and no key | `packages/core/test/salary-proof.test.ts`; `e2e/full/temporary.spec.ts` reads the downloaded file |
| End to end on testnet: a paid worker opens their sealed terms from chain, writes a proof, and `pnpm payday proof <file>` says Paid; a copy with the amount changed by 10 units does not match | `pnpm run proof:testnet` (24 Dec 2026; the files are deleted after) |
| In the browser, the worker sees the warning and downloads the file, which holds the salary; no salary appears in the console or a URL | `e2e/full/temporary.spec.ts` |
| `/proof` gives clear messages for broken and oversized files, "could not check" when RPC is down, and sends no file content anywhere | `e2e/quick/proof.spec.ts`; the unreachable RPC case ran until 30 Dec 2026 |

## Verification and the CLI

| Claim | Test or command |
|---|---|
| The official demo run verifies with all seven checks | `pnpm verify` |
| Verification reports `FAILED` for a wrong delta, a wrong total, a missing roster item and a vault not made by the factory; `INCOMPLETE` for an unfunded or unfinished run; `NO_RUN` (exit 4) for a period with no run | `pnpm --filter @payday/core test` (verify); `pnpm --filter @payday/cli test` |
| Each of 16 reads, made to fail once, gives `VERIFIED`; made to fail always, gives `COULD_NOT_CHECK` (exit 3) and never `FAILED`; made to return "not found", gives the right verdict for that read | `pnpm --filter @payday/core test` (collect) |
| Browser network errors ("Failed to fetch", "NetworkError", "Load failed", "Network Error") and timeouts are retried | `pnpm --filter @payday/core test` (collect) |
| Each check is reported before the verdict | `pnpm --filter @payday/core test` (collect); `e2e/quick/check.spec.ts` |
| Checking the official run took 1.8 to 1.9 s in four of five Node runs (4.1 s in the fifth) and 2.4 to 3.4 s in Chromium, Firefox and WebKit, against about 11.6 s in Node before the reads ran in parallel (23 Dec 2026, development machine) | `verifyRun` timed in a script; `e2e/verify.spec.ts` prints the browser time |
| Without RPC events, check 6 uses the saved copy ("from saved copy"); without both, the result is `VERIFIED (6 of 7 checks)` | `pnpm test:live` (against the official run, with RPC events hidden) |
| The worker refuses terms with a wrong amount, a wrong blinding value or the wrong key | `pnpm --filter @payday/core test` (terms) |
| A worker decrypts the exact amount of each payment, and the vault's balance can be rebuilt from its events | `pnpm --filter @payday/core test` (wallet) |
| Totals print with the token's unit; 300 s is labelled a demo setting; the reopened count shows when above 0 | `pnpm --filter @payday/cli test` |
| The demo stops when a transaction would pass the fee cap, and fits at a 242× rent price (measured on testnet on 22 Dec 2026 as the price of the fee probe) | `pnpm --filter @payday/cli test` (demo preflight) |
| A full demo spent 0.61 to 1.16 XLM and took 2 min 18 s to 3 min 23 s (ten runs on macOS and Ubuntu, 23 and 24 Dec 2026; testnet fees change during the day) | `pnpm demo` prints the fees per account |
| The official run of the 24 Dec redeploy spent 9.90 XLM in 2 min 51 s: its fee check measured testnet rent at 224.3 times the normal price at that moment | `pnpm run redeploy:testnet` prints the fee check and the fees per account |
| The README's `@payday/core` example runs | `pnpm --filter @payday/core test` (example) |
| pnpm 9.15.9 and 10.20.0 stop with `ERR_PNPM_UNSUPPORTED_ENGINE` and the required version; pnpm 11.0.0 switches itself to 12.3.4 and installs without changing the lockfile (23 Dec 2026) | `npx pnpm@<version> install` in a fresh clone, with an empty `PNPM_HOME` |

## Platforms

| Claim | Run |
|---|---|
| On Ubuntu 24.04 (GitHub Actions, no caches) `pnpm install && pnpm demo` ends in `VERIFIED`: 2 min 30 s wall time, peak memory 392 MiB, and after the redesign 2 min 33 s, 400 MiB, with the browser tests passing (23 Dec 2026) | [testnet-demo](https://github.com/sarinr/private-payday/actions/runs/51295375781), [testnet-demo after the redesign](https://github.com/sarinr/private-payday/actions/runs/51333371947) (`time.txt` in each artifact) |
| On the same runner the contract build, tests, clippy and wasm hash check pass, and the web app's browser tests pass in Chromium, Firefox and WebKit | [contracts](https://github.com/sarinr/private-payday/actions/runs/51295374954), [web](https://github.com/sarinr/private-payday/actions/runs/51295374979), [testnet-demo](https://github.com/sarinr/private-payday/actions/runs/51295375781) |

## History

### Earlier web app (before the redesign)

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

https://private-payday.pages.dev, deployed from a clean checkout of commit `14a48cd` on 24 Dec 2026, after the redeploy. The live `index.html` equals the clean build. `/.well-known/stellar.toml` is served as `text/plain` with `Access-Control-Allow-Origin: *`; other paths are not (the `_headers` file removes Cloudflare's default CORS header, then adds it back for that file).

`BASE_URL=https://private-payday.pages.dev GUEST_BROWSERS=firefox,safari,phone-chrome,phone-safari pnpm --filter @payday/web exec playwright test --workers 4`, a full guest payroll in all five browsers: Chromium 27 passed, Firefox 11, Pixel 7 11, iPhone 15 10, WebKit 10 passed and 1 failed: the desktop WebKit page crashed while paying (Playwright reported "Page crashed"), with five payrolls proving in parallel. Run alone afterwards, the WebKit payroll passed 2 of 2. No prover worker restarts in the passing runs.

Earlier on 24 Dec, the same live run on `19992cc` failed both phone payrolls on an accessibility check (a payslip table that scrolled sideways at phone width could not be reached with the keyboard); fixed in `14a48cd`.

The final site was deployed from a clean checkout of `cafbc2f` (the commits after it change only docs): the same live run passed 88, failed 0, with the full guest payroll and salary proof in all five browsers and no prover restarts.

CI `testnet-demo` on `cafbc2f` ([run 51574140290](https://github.com/sarinr/private-payday/actions/runs/51574140290)): the first attempt ran the demo to `VERIFIED` (0.61 XLM) and passed `pnpm test:live`, but one browser test failed: the WebKit page closed while making the prover check's proofs on the Linux runner, the WebKit crash noted under Limitations. The rerun passed everything: demo `VERIFIED` in 2 min 30 s for 0.61 XLM, `pnpm test:live` 18 passed, 60 browser tests passed, no prover restarts.

Release [v0.1.0](https://github.com/sarinr/private-payday/releases/tag/v0.1.0) (tag on `dca188a`) carries the four wasm files and `SHA256SUMS`; the downloaded files match `SHA256SUMS` and `gh attestation verify` passes for each.

After the salary proof, the site was deployed from a clean checkout of `261fc39`: `BASE_URL=https://private-payday.pages.dev GUEST_BROWSERS=firefox,safari,phone-chrome,phone-safari pnpm --filter @payday/web exec playwright test --workers 3` passed 88, failed 0: Chromium 33, Firefox 14, WebKit 14, Pixel 7 14, iPhone 15 13. The full guest payroll, with "Prove my salary" and the check in a separate browser context, passed in all five browsers, with no prover restarts.

After the Circle testnet USDC deployment, the site was deployed from a clean checkout of `32a2f57`: `BASE_URL=https://private-payday.pages.dev pnpm --filter @payday/web exec playwright test --workers 4` passed 76, failed 0 (verify pages including both Circle testnet USDC months and the earlier factory's vault, in all five browsers; the full guest payroll in Chromium), with no prover restarts.

#### Before the redeploy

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

## Earlier deployments

The first deployment (test dollars and Circle testnet USDC) stays on testnet, and its check links keep working: verification asks every known factory, these included. Its code is in `deployments/wasm/v0.1`.

| Contract | Address |
|---|---|
| Payday factory | [`CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ`](https://lab.stellar.org/r/testnet/contract/CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ) |
| Payroll vault, official run | [`CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS`](https://lab.stellar.org/r/testnet/contract/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS) |
| Confidential token | [`CCRGUXYMZRTHFIC6EO4WBKHODOMWW7AGI6JVIJ5VDNG4CBFRYPPK5FBN`](https://lab.stellar.org/r/testnet/contract/CCRGUXYMZRTHFIC6EO4WBKHODOMWW7AGI6JVIJ5VDNG4CBFRYPPK5FBN) |
| Proof verifier | [`CA2OCYUQ5XH3O3IQUBRLSDIXNSDYSC64RVMP7WQPCASE35H4MKXQONVE`](https://lab.stellar.org/r/testnet/contract/CA2OCYUQ5XH3O3IQUBRLSDIXNSDYSC64RVMP7WQPCASE35H4MKXQONVE) |
| Auditor registry | [`CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS`](https://lab.stellar.org/r/testnet/contract/CBTHIRCMGF7HP6L2UWNCDW32BMI6ZSC46LBFVFSQ6EDN4CB2UMFLRVPS) |
| Test dollar (PTD) | [`CA3HVVUDV7XSKWKHB6V34PWG4QFNTL7P7C6ZLLNU5FHDEX2AGJ3ZDI76`](https://lab.stellar.org/r/testnet/contract/CA3HVVUDV7XSKWKHB6V34PWG4QFNTL7P7C6ZLLNU5FHDEX2AGJ3ZDI76) |
| Circle testnet USDC factory | [`CC2TLOSCDMU4H5US2M3QQQQOMFR6KEWXYCSBCPRWH4CC4B5C6FT44EUG`](https://lab.stellar.org/r/testnet/contract/CC2TLOSCDMU4H5US2M3QQQQOMFR6KEWXYCSBCPRWH4CC4B5C6FT44EUG) |
| Circle testnet USDC confidential token | [`CBMWM2X7K3ZRABZNJ5NIDMXG4POKOT5PLJ4K66FC2QVVZFSHTG6UZT5T`](https://lab.stellar.org/r/testnet/contract/CBMWM2X7K3ZRABZNJ5NIDMXG4POKOT5PLJ4K66FC2QVVZFSHTG6UZT5T) |
| Circle testnet USDC run vault | [`CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G`](https://lab.stellar.org/r/testnet/contract/CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G) |

All addresses are in [`deployments/testnet-demo.json`](../deployments/testnet-demo.json) and [`deployments/testnet-circle.json`](../deployments/testnet-circle.json).

- Official run, December 2026: [check](https://private-payday.pages.dev/verify/CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS/202612); transactions [open](https://stellar.expert/explorer/testnet/tx/56cdbc9d91e7e16bd9427f53378fbca1b27176de776db4074b55cde9ff1a4c78), [fund](https://stellar.expert/explorer/testnet/tx/c71deed5619eee1b47aae966068932e35ed3fe09e356a8e64f52c6fb57472352), [first payment](https://stellar.expert/explorer/testnet/tx/a1217fabb5801a9558b95d156d1f860adad33aea817057b9fe452c63a09fc0d1), [rejected underpayment](https://stellar.expert/explorer/testnet/tx/6614f103580b033ddeb11106d6b349d2555f6167cb60a505275740aeb60eb4ba).
- Circle testnet USDC, two months: [December 2026](https://private-payday.pages.dev/verify/CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G/202612) and [January 2027](https://private-payday.pages.dev/verify/CAZDRR62K5EOO2WM5GOYDZZLMAESP5WSGYTELDLKVGEAZPKQQHIKIC4G/202701); transactions [fund December](https://stellar.expert/explorer/testnet/tx/900ab76a6d48e47d1c7f10498164f9db16adb27e4e653f4026b28b88d25d302c), [worker ends agreement](https://stellar.expert/explorer/testnet/tx/49414b887720b0a5914e5eaa818223506b4f63a0d17947298e33b17797b5d8a2), [open January](https://stellar.expert/explorer/testnet/tx/9e4f02328d296adfbbee45881b175757886e97763afb6de39888cd20dcae0d39), [fund January](https://stellar.expert/explorer/testnet/tx/92bf8147d8379aec2bd22b9aea71e351d1d970a7fcdc4fa9c12bacb74bdc6a8e), [withdrawal](https://stellar.expert/explorer/testnet/tx/2a7ae2c4e7ccd417a488291047105ab8e8280c63e4f22ac9cb1b3779b86ad550).
- The earlier "Try to cheat" target: [`deployments/testnet-demo.cheat.json`](../deployments/testnet-demo.cheat.json).
