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
| A worker's own auditor key | What that worker receives and what they send privately | A key only the worker holds: registered with `register_auditor` or `join`, one per account, never replaceable |
| The company's auditor, on a worker's private send | Nothing: a private send is encrypted to the sender's own auditor and the recipient's auditor | Tested on testnet (`scripts/v02-testnet.ts --extras`) |
| The default worker auditor (id 0) | Payments received by workers registered under it, not by workers who joined with their own key | The id 0 auditor key, held by the operator of this deployment |
| Anyone | The public column above, and whether every worker with an accepted agreement was paid exactly what they agreed | Stellar RPC and `payday verify` |

Auditor keys can read but cannot move money.

## Auditor access files

An employer can save an encrypted file for an auditor. Whoever has the file and its password reads every payment the company makes, **including future ones**. The company's auditor key is fixed when the company is created, so this access can't be cancelled later.

- The file holds the network, factory, vault, token, company name, auditor id, the company auditor key, and the public payment events this browser saved. It holds no vault key, wallet signature, `r_a` or worker name.
- It is encrypted with the password only: a weak password, or one sent together with the file, protects nothing.
- The auditor's page keeps the key in memory and asks for the file again after a reload. Nothing is uploaded.

## Prepared payday

- The employer's browser prepares every payment of a funded month. It signs only their hashes. Anyone can then upload them, so they are public before payday. They carry the same hidden data as a normal payment, not the amounts.
- The plan reveals the order of payments and their count, which is the roster size and already public.

## Keys from a wallet

- A wallet signs one fixed message, which names the app, network, token contract, purpose and version. HKDF-SHA256 turns the signature into separate keys by label: the account, the auditor, the company salt, the vault, the company auditor, and each salary's `r_a`.
- The signature and the keys stay in the page's memory. They are never stored, logged or sent. The first time, the message is signed twice and compared; after that the page remembers only that this wallet passed.
- A wallet employer's salaries are kept in that browser only encrypted (AES-GCM), with a key derived from the wallet signature (label `salary-store:<vault>`). The stored text opens nothing without that signature, and it is never sent. After a reload, "Unlock my payroll" asks for the key message once and opens them again. In another browser the employer types them again, and the page checks each one against the commitment on chain using the `r_a` it derives from the wallet signature and the typed salary.
- Which wallet and address were connected is kept by the Stellar Wallets Kit in browser storage, so a reload shows the same wallet without asking it. Disconnecting clears it and the keys.
- The page creates and uses these keys, so you trust the page for that. Signing the key message on another site would give that site the keys: the page says to sign it only on private-payday.pages.dev.

## Salary proofs

A worker can choose to prove their own salary to someone, with a salary proof file ("Prove my salary" in the web app). The file holds the network, factory, vault, month, agreement id, the worker's address, the salary `v` and its blinding value `r_a`. It holds no spending key, viewing key or vault key, and nobody else's salary.

- Whoever gets the file can read the worker's salary for that agreement, **in every month the agreement covers**: the agreement's commitment `C_agreed` is the same each month, so the same `(v, r_a)` opens it every time.
- The file can be forwarded, and it cannot be taken back. The web app says so before it creates the file.
- The checker (`/proof` in the web app, or `pnpm payday proof <file>`) reads the file locally and checks it only against chain data; the file is never uploaded. The web app never puts the amount or `r_a` in a URL, a log or browser storage.
- It proves that this payroll vault, created by this project's factory, paid this worker account this salary for that month. It does not prove that the person showing the file controls the worker account, or who the employer is in real life.

## Limits

- The on-chain proofs are not zero-knowledge. The amounts are not published, but the proofs come with no formal guarantee that they leak nothing about them. The token's verifier accepts only non-zero-knowledge UltraHonk proofs, and OpenZeppelin states that it has not established whether parts of such proofs leak private values ([OpenZeppelin's explanation](https://github.com/OpenZeppelin/stellar-contracts/blob/v0.8.0/packages/confidential/README.md#zero-knowledge-setting)). This project makes no stronger claim.
- Workers registered under the default auditor (id 0) can have their received payments read by the operator's id 0 key. Workers who join with their own key are not affected.
- Join requests are public: anyone can see which accounts asked to join which company.
- If a salary stays the same, observers can see that the same agreement is paid each month, but not the amount.
- In a small team, the public total can reveal salaries: with two workers, either one's salary gives away the other's.
- When exactly one person joins or leaves between two months, the change in the public total is that person's salary, whatever the team size. The web app says so before it locks the money.
- Two offers made to the same worker with version 0.3.0 or earlier, for example after a decline, share a blinding value: anyone can find the difference between the two amounts by guessing. Offers made later don't.
- A withdrawal from the token is public. A worker who withdraws a whole salary reveals it; the web app warns before every withdrawal.
- Anyone who learns `r_t` for one payment can compute `r_a`, and so the salary. Only the payer, the worker and the worker's auditor can derive `r_t`.

## What the web app keeps in the browser

- **Roles**: per address and network, the vault and factory of each company, and the last role used. Invite links opened in this browser (vault and invite id). No names, amounts or keys.
- **Payments for an auditor**: the public events of a wallet employer's payments, because Stellar RPC drops them after about 7 days. Encrypted with a key from the wallet signature.
- **Activity**: the transaction hashes this browser sent for a vault, with a short label and the signing account, per vault. No amounts.
- **Balances and the vault's state**: the values and blinding values that open them, and the last ledger read, so the money can be opened after Stellar RPC drops old events. For a wallet, encrypted (AES-GCM) with a key from the wallet signature; for temporary accounts, in the tab only. Backups made with "Download backup" are encrypted the same way for wallets; a temporary account's backup holds its test keys in plain text, and the page says so before saving it.
- **A signed withdrawal or private send** whose result the page has not seen yet: its transaction hash, the last second it can be included, and the public spendable commitments before and after it, until the chain answers. No amount. Before the same action can run again, the page asks the chain whether the first one went through, so nothing is sent twice.
- **A cross-chain transfer** in progress: the EVM account, its nonce and block before the burn, the amount and the payroll month (the month's total is public), and the burn and delivery hashes. No key.
- **A signed payday that is not set yet**: its prepared payments, which the upload makes public. No salary, key or `r_a`. Removed once payday is set.
- **Temporary accounts** (this tab only, sessionStorage): their test keys.
- When storage is blocked or full, the page keeps these in its memory instead and still reports every confirmed transaction as done; only staying connected after a refresh needs storage.

