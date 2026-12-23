# Third-party notices

## OpenZeppelin Stellar Contracts

Version 0.8.0 (`github.com/OpenZeppelin/stellar-contracts`, tag `v0.8.0`). The
crates `stellar-confidential`, `stellar-contract-utils` and `stellar-tokens` are
compiled into the contracts in `contracts/`, and the example auditor and
verifier contracts are included as built wasm in `contracts/testdata` and
`deployments/wasm`.

```
MIT License

Copyright (c) 2024 OpenZeppelin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## rs-soroban-ultrahonk (Nethermind)

`ultrahonk_soroban_verifier`, compiled into OpenZeppelin's verifier contract
(`confidential_verifier_example.wasm`). Dual-licensed MIT or Apache-2.0; the
MIT licence:

```
MIT License

Copyright (c) 2025 Yugo Cabrio
Copyright (c) 2025 Changmin Cho
Copyright (c) 2026 Nethermind

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## stellar-confidential-token-sdk

Commit `aad17069714713bcb36fa376d0f2a87743e8e2a7`, installed by pnpm and used by
the TypeScript packages. MIT licence, in `vendor/ct-sdk/LICENSE`.

## Other dependencies

Installed by package managers with their own licence files; none are committed:

| Package | Licence |
|---|---|
| soroban-sdk 28.0.0 (compiled into the contracts) | Apache-2.0 |
| @stellar/stellar-sdk | Apache-2.0 |
| @aztec/bb.js 0.87.0 | MIT |
| @noir-lang/noir_js 1.0.0-beta.11 | MIT OR Apache-2.0 |
| React, Vite, buffer | MIT |
| Playwright (tests only) | Apache-2.0 |
| @fontsource-variable/archivo 5.3.1: the Archivo typeface, served with the web app | SIL Open Font License 1.1 |
| @axe-core/playwright 4.14.1 (tests only) | MPL-2.0 |
