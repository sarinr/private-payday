# AGENTS.md

## Setup

- Node.js 22.12 or later and pnpm 12.3.4 or later (`npm install -g pnpm@12.3.4`): `pnpm install`.
- Contracts only: Rust 1.100.1 (`rust-toolchain.toml`, target `wasm32v1-none`) and Stellar CLI 30.0.1.

## Commands

| Command | What it does |
|---|---|
| `pnpm test` | Core and CLI tests |
| `pnpm test:live` | Verification against the official run on testnet |
| `pnpm check:wasm` | Committed wasm matches `SHA256SUMS` and the deployment |
| `pnpm check:repo` | No tracked scratch files and no local paths |
| `GITHUB_TOKEN=$(gh auth token) pnpm check:build` | SEP-55: the wasm each deployed contract runs, downloaded from testnet, matches a GitHub attestation from its `source_repo` (both deployments) |
| `pnpm payday proof <file>` | Check a salary proof against chain data. Exit codes: 0 paid, 1 does not match or not paid, 2 invalid file, 3 could not check |
| `pnpm run proof:testnet` | A worker is paid, writes a salary proof, and `payday proof` checks it on testnet |
| `pnpm exec tsx scripts/circle-employer.ts`, then `pnpm exec tsx scripts/circle-run.ts` | The Circle testnet USDC employer (fund it by hand at faucet.circle.com), then two months of payroll in Circle testnet USDC |
| `pnpm build:contracts` | `sh scripts/build-contracts.sh` (the only build command, with the `source_repo` and `home_domain` metadata), then copies the wasm to `deployments/wasm` and rewrites `SHA256SUMS` |
| `pnpm test:contracts` | `sh scripts/build-contracts.sh`, `cargo test`, `cargo clippy --all-targets -- -D warnings` |
| `pnpm check:contract-docs` | After a build: every function, type, field, enum value, error and event we wrote has a doc |
| `pnpm exec tsx scripts/compare-wasm.ts <old> <new>` | Two builds differ only in docs and metadata: code identical, data identical except spec marker hashes |
| `sh scripts/check-wasm.sh --rebuilt` | After a contract build: rebuilt wasm equals the committed wasm |
| `pnpm demo` | A fresh payroll run on testnet, then verification |
| `pnpm verify [<vault> <period>]` | Verify a run (default: the official run). Exit codes: 0 VERIFIED, 1 FAILED, 2 INCOMPLETE, 3 COULD_NOT_CHECK, 4 NO_RUN |
| `pnpm companies:testnet` | Five `create_company` calls at once on testnet; all must be created |
| `pnpm withdraw:testnet` | A worker is paid and withdraws in two parts on testnet, with real proofs |
| `pnpm exec tsc -p tsconfig.json`, `pnpm --filter <pkg> typecheck` | Type checks (strict, no unused locals or parameters) |
| `pnpm --filter @payday/web dev` | Web app on `http://localhost:5173` |
| `pnpm --filter @payday/web build && pnpm --filter @payday/web test:e2e` | Production build, then browser tests against testnet |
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
- Commits: Conventional Commits, imperative lowercase subject under 72 characters, no body or footer.
