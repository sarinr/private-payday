# Test and deploy artifacts

OpenZeppelin `stellar-contracts` example contracts, unmodified, built from tag
`v0.8.0` (commit `ddc327eb92d63709436da3a8455f641c2d5476c5`) with Stellar CLI
30.0.1 and rustc 1.100.1:

```sh
git clone --depth 1 -b v0.8.0 https://github.com/OpenZeppelin/stellar-contracts oz
cd oz
stellar contract build --package confidential-auditor-example
stellar contract build --package confidential-verifier-example
```

`SHA256SUMS` records the files used by the tests and by `scripts/deploy.ts`.
The verification keys registered on the verifier come from the same tag
(`packages/confidential/circuits/vks/*.vk.bin`) and are pinned in
`scripts/deploy.ts`.
