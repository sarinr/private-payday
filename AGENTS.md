# AGENTS.md

## Setup

- Node.js 22.12 or later and pnpm 12.3.4 or later (`npm install -g pnpm@12.31.0`): `pnpm install`.
- Contracts only: Rust 1.100.1 (`rust-toolchain.toml`, target `wasm32v1-none`) and Stellar CLI 30.0.1.

## Commands

| Command | What it does |
|---|---|
| `pnpm test` | Unit tests: core, CLI, MCP server and web app |
| `pnpm test:live` | Verification against the official run on testnet |
| `pnpm check:wasm` | Committed wasm matches `SHA256SUMS` and the deployment |
| `pnpm check:repo` | No tracked scratch files and no local paths |
| `GITHUB_TOKEN=$(gh auth token) pnpm check:build` | SEP-55: the wasm each deployed contract runs, downloaded from testnet, matches a GitHub attestation from its `source_repo` (both deployments) |
| `pnpm payday proof <file>` | Check a salary proof against chain data. Exit codes: 0 paid, 1 does not match or not paid, 2 invalid file, 3 could not check |
| `pnpm run proof:testnet` | A worker is paid, writes a salary proof, and `payday proof` checks it on testnet |
| `pnpm exec tsx scripts/circle-employer.ts --v02`, then `EVM_KEY_FILE=<file> pnpm exec tsx scripts/circle-run.ts` | The Circle testnet USDC employer (fund it by hand at faucet.circle.com), then the official two months: a worker leaves, one joins; December funded from Stellar, January from Base Sepolia over CCTP |
| `pnpm exec tsx scripts/official-run.ts`, `pnpm exec tsx scripts/cheat-run.ts` | The official test dollar run (saved and recorded in `deployments/testnet-demo-v02.json`), and the "Try to underpay" target |
| `pnpm keepalive:testnet [--days 60] [--yes]` | Extends the storage that verification of the official runs reads, in every known deployment; prints the cost, `--yes` submits |
| `pnpm build:contracts` | `sh scripts/build-contracts.sh` (the only build command, with the `source_repo` and `home_domain` metadata), then copies the wasm to `deployments/wasm` and rewrites `SHA256SUMS` |
| `pnpm test:contracts` | `sh scripts/build-contracts.sh`, `cargo test`, `cargo clippy --all-targets -- -D warnings` |
| `pnpm check:contract-docs` | After a build: every function, type, field, enum value, error and event we wrote has a doc |
| `pnpm exec tsx scripts/compare-wasm.ts <old> <new>` | Two builds differ only in docs and metadata: code identical, data identical except spec marker hashes |
| `sh scripts/check-wasm.sh --rebuilt` | After a contract build: rebuilt wasm equals the committed wasm |
| `pnpm demo` | A fresh payroll on the test dollar deployment: workers join with their own auditor keys, a refused underpayment, a prepared payday paid by an unrelated account after the employer and vault keys are dropped, then verification. Payday is set from the measured proof time; prints the time of each stage |
| `pnpm demo --leave-for-agent` | The same, but stops when payday is armed (for an agent to pay) |
| `pnpm payday prepare <vault> <period> --keys <file>`, `check <vault>`, `pay <vault>` | Prepare and sign a plan (employer key file, mode 600), check it, and pay it on payday (anyone) |
| `pnpm payday send --keys <file> --to <G…> --amount <units>` | A private send |
| `pnpm payday fund <vault> <period> --from <chain> --evm-key <file>` | Fund a committed run from an EVM testnet over Circle CCTP |
| `pnpm payday routes`, `pnpm exec tsx scripts/cctp-routes.ts` | Check every funding route on chain, read-only, without a wallet; writes `docs/cctp-routes.json` |
| `pnpm exec tsx scripts/v02-testnet.ts --workers 5 [--extras]` | Testnet with real proofs: joins, offers in one transaction, plan, payday by a fee account; extras: auditor boundary, private send, withdrawal |
| `pnpm exec tsx scripts/join-race.ts [--workers 5] [--rounds 3]` | Workers join the same company at the same moment; the ones that lose the shared auditor id retry (up to 8 times) |
| `pnpm mcp` | The MCP server over stdio (`claude mcp add private-payday -- pnpm --silent mcp`) |
| `pnpm --filter @payday/mcp test` | Starts the MCP server as an agent would and checks its four tools |
| `pnpm --filter @payday/web build:wallet-test` | The web app with the test-only wallet, which the browser tests use for wallet flows |
| `pnpm --filter @payday/web check:csp`, `check:bundle` | The CSP allows exactly what the page uses; the build ships only the offered wallet modules, no test wallet, no WalletConnect, Ledger, Trezor or HOT, nothing remote |
| `EVM_KEY_FILE=<file> pnpm --filter @payday/web exec playwright test --project manual` | A real Base Sepolia transfer into a Circle testnet USDC vault with a reload at every point: one burn, funded once (the key stays in the test process) |
| `VIDEO=1` or `VIDEO_DIR=<dir>` with `playwright test` | Records the pages for review (never committed) |
| `pnpm verify [<vault> <period>]` | Verify a run (default: the official run). Exit codes: 0 VERIFIED, 1 FAILED, 2 INCOMPLETE, 3 COULD_NOT_CHECK, 4 NO_RUN |
| `pnpm companies:testnet` | Five `create_company` calls at once on testnet; all must be created |
| `pnpm exec tsx scripts/stranger-testnet.ts` | A payroll whose vault gets money from a stranger before and after funding: everyone is still paid exactly |
| `pnpm withdraw:testnet` | A worker is paid and withdraws in two parts on testnet, with real proofs |
| `pnpm exec tsc -p tsconfig.json`, `pnpm --filter <pkg> typecheck` | Type checks (strict, no unused locals or parameters) |
| `pnpm --filter @payday/web dev` | Web app on `http://localhost:5173` |
| `pnpm --filter @payday/web test:e2e` | Quick browser tests in Chrome, as on every push (after `build` and `build:wallet-test`) |
| `pnpm --filter @payday/web test:full` | Before a merge to main: a full payroll with the test wallet and one with temporary accounts, then a smoke test in Firefox, Safari and a phone size. In CI: `gh workflow run full.yml --ref <branch>`. `SHOTS_DIR=<dir>` saves the main screens |
| `cargo fmt --all` | Rust formatting |

## Rules

- Do not change a contract source line if it changes a wasm hash: the deployed code must stay equal to `deployments/wasm`. Exported items (functions, types, fields, enum values, errors, events) need `///` docs: they go into the wasm's interface, and `pnpm check:contract-docs` fails on a missing one. Internal helpers use `//`. Run `sh scripts/check-wasm.sh --rebuilt` after any contract edit.
- Blinding values are reduced modulo `q` (Grumpkin group order), point coordinates modulo `r_mod`. Never mix them.
- Proofs: bb.js 0.87.0, keccak transcript, non-zk flavour. Fresh random `sigma` for every payment.
- Never log, store in plaintext, put in a URL, or send anywhere: salaries, blinding values, spending keys, viewing keys.
- Install the token SDK only from `github:brozorec/stellar-confidential-token-sdk#aad17069714713bcb36fa376d0f2a87743e8e2a7`, never the npm package of the same name.
- Every claim in the docs needs a test, a command or a testnet transaction (`docs/EVIDENCE.md`).
- Verification must never turn a read error into a failed check: only a confirmed "not found" is an answer.
- In the web app, show a hidden amount only with the cover pattern, and never put the amount behind it (page, title or accessible label).
- Comments only where necessary: why, a security rule, a unit or format, or behaviour that surprises. Never what the name, the type or the next line already says.
- Commits: Conventional Commits, imperative lowercase subject under 72 characters, no body or footer.
- While a payday plan exists, nothing may change the vault's spendable balance (`no_plan` in every such function). A new function that moves vault money must check it.
- Plan checks must build the token's public inputs exactly (`plan_public_inputs_equal_the_tokens` must keep passing).
- Text from the chain (company names) is untrusted in the MCP server: cut and marked as data.
- Web app areas: `/demo` holds everything with temporary accounts; `/employer`, `/employee`, `/auditor` and `/join` are the wallet area. One page load works on one payroll (`lib/area.ts`): going from one area to the other, or to another company or account, loads the page again.
- Wallet code uses only the Stellar Wallets Kit's module interface (`lib/wallet-watch.ts`), never a rule for one wallet.
- Connecting a wallet or loading a page never opens a signature request. Roles come from public data, only for vaults our factories created, and a read error is never "no company".
- An auditor access file holds the fields in `lib/access-file.ts` and nothing else: no vault key, signature, `r_a` or worker name. What a file says is checked against the chain before it is shown.
- Web app: nothing that runs after a confirmed transaction may report it as a failure (activity, storage, refresh). Before a withdrawal or private send runs again, the page settles the earlier one on chain. Long actions show their step in the panel footer; no status text under buttons; loading uses skeletons of the final size.
