// The EVM library the funding flow uses, re-exported so scripts and the CLI
// use the same pinned version as the web app.
export * from "viem";
export { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
