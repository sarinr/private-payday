# Vendored licences

`ct-sdk/LICENSE` is the licence of the confidential token SDK,
`github:brozorec/stellar-confidential-token-sdk` at commit
`aad17069714713bcb36fa376d0f2a87743e8e2a7` (MIT, version 0.3.0). The SDK is
installed by pnpm from that commit (`package.json`); its source is not
committed.

Do not install the npm package `stellar-confidential-token-sdk`: it comes from
a different repository and uses a different Noir version.

`scripts/fetch-oz.sh` fetches OpenZeppelin `stellar-contracts` v0.8.0 into
`vendor/oz` (not committed) to rebuild the wasm in `contracts/testdata`.
