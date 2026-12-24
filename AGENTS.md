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
| `pnpm test:contracts` | `stellar contract build`, `cargo test`, `cargo clippy --all-targets -- -D warnings` |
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

- Do not change a contract source line if it changes a wasm hash: the deployed code must stay equal to `deployments/wasm`. Exported items in the vault use `//` comments because `///` docs go into the wasm. Run `sh scripts/check-wasm.sh --rebuilt` after any contract edit.
- Blinding values are reduced modulo `q` (Grumpkin group order), point coordinates modulo `r_mod`. Never mix them.
- Proofs: bb.js 0.87.0, keccak transcript, non-zk flavour. Fresh random `sigma` for every payment.
- Never log, store in plaintext, put in a URL, or send anywhere: salaries, blinding values, spending keys, viewing keys.
- Install the token SDK only from `github:brozorec/stellar-confidential-token-sdk#aad17069714713bcb36fa376d0f2a87743e8e2a7`, never the npm package of the same name.
- Every claim in the docs needs a test, a command or a testnet transaction (`docs/EVIDENCE.md`).
- Verification must never turn a read error into a failed check: only a confirmed "not found" is an answer.
- In the web app, show a hidden amount only with the cover pattern, and never put the amount behind it (page, title or accessible label).
- Commits: Conventional Commits, imperative lowercase subject under 72 characters, no body or footer.
