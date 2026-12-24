# Privacy

## Published and not published

| Not published | Public |
|---|---|
| Each salary | Who works for which company, and when they are paid |
| Each payment amount | The payroll total of each run (`total`, revealed by funding) |
| The vault's balance during a payout | The number of workers on each run |
| A worker's confidential balance | Any amount withdrawn from the token, and every deposit |
| The vault's spending key and the blinding values | Commitments, `delta` of each payment, and `r_sum` of each run |

## Who can decrypt what

| Who | Can read | With |
|---|---|---|
| The worker | Their own salary (from the sealed terms) and every payment they receive | Their viewing key |
| The employer | Every salary and payment of the company | The agreements it created, and the vault's key |
| The company's auditor | Every payment the vault makes, and the vault's balance after each | The company auditor key, registered when the company is created |
| The default worker auditor (id 0) | Every payment received by workers registered under it, including all workers the demo and the web app create | The id 0 auditor key, held by the operator of this deployment |
| Anyone | The public column above, and whether every worker with an accepted agreement was paid exactly what they agreed | Stellar RPC and `payday verify` |

Auditor keys can read but cannot move money.

## Salary proofs

A worker can choose to prove their own salary to someone, with a salary proof file ("Prove my salary" in the web app). The file holds the network, factory, vault, month, agreement id, the worker's address, the salary `v` and its blinding value `r_a`. It holds no spending key, viewing key or vault key, and nobody else's salary.

- Whoever gets the file can read the worker's salary for that agreement, **in every month the agreement covers**: the agreement's commitment `C_agreed` is the same each month, so the same `(v, r_a)` opens it every time.
- The file can be forwarded, and it cannot be taken back. The web app says so before it creates the file.
- The checker (`/proof` in the web app, or `pnpm payday proof <file>`) reads the file locally and checks it only against chain data; the file is never uploaded. The web app never puts the amount or `r_a` in a URL, a log or browser storage.
- It proves that this payroll vault, created by this project's factory, paid this worker account this salary for that month. It does not prove that the person showing the file controls the worker account, or who the employer is in real life.

## Limits

- The on-chain proofs are not zero-knowledge. The amounts are not published, but the proofs come with no formal guarantee that they leak nothing about them. The token's verifier accepts only non-zero-knowledge UltraHonk proofs, and OpenZeppelin states that it has not established whether parts of such proofs leak private values ([OpenZeppelin's explanation](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting)). This project makes no stronger claim.
- The demo's default worker auditor can read payments that workers receive.
- If a salary stays the same, observers can see that the same agreement is paid each month, but not the amount.
- In a small team, the public total can reveal salaries: with two workers, either one's salary gives away the other's.
- A withdrawal from the token is public. A worker who withdraws a whole salary reveals it; the web app warns before every withdrawal.
- Anyone who learns `r_t` for one payment can compute `r_a`, and so the salary. Only the payer, the worker and the worker's auditor can derive `r_t`.
