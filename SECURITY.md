# Security

Private Payday is unaudited and runs on Stellar testnet only, with test money. Do not use it for real salaries or real funds.

## Reporting a problem

Please report a security problem privately, through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability** (https://github.com/sarinr/private-payday/security/advisories/new). Do not open a public issue for it.

Include what you found, how to reproduce it, and what it lets someone do.

## In scope

- The contracts in `contracts/` (payroll vault, factory, confidential token wrapper, test-dollar faucet), for example a way to move escrow other than through the match check, or to pay a worker other than the one stored.
- Verification (`packages/core`, `pnpm verify`, the verify page): a run reported as `VERIFIED` that should not be, or a read error turned into a result.
- The salary proof check (`/proof`, `pnpm payday proof`): a proof accepted that does not match the chain.
- Anything that sends a salary, blinding value, spending key or viewing key to a server, a URL, a log or browser storage where the docs say it does not.
- Payday plans: a way to change, discard or block an armed plan, to pay before `pay_by`, to make a plan armed that the token then refuses, or to change the vault's spendable balance while a plan exists.
- Funding from another chain: anything that lets the page send USDC anywhere other than Circle's Stellar forwarder with the vault named in the hook.
- The MCP server (`packages/mcp`): any way for an agent to change who is paid or how much.
- Wallet keys: anything that stores or sends the key message signature or the keys derived from it.

## Out of scope

- OpenZeppelin's confidential token library, verifier and auditor registry, and the Noir circuits and prover: please report those to OpenZeppelin. The known limits of the non-zero-knowledge proofs are described in the README.
- Stellar testnet, its RPC, friendbot and Circle's faucet.
- Problems that need a temporary account's test keys, which live in your own browser tab.
