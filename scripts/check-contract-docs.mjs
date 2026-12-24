// Reads the interface of each built contract (the wasm's contractspecv0, via
// `stellar contract info interface`) and fails if a function, type, field,
// enum value, error or event we wrote has no doc. Items inherited from
// OpenZeppelin's libraries are listed below and left as they are.
// Usage: node scripts/check-contract-docs.mjs [wasm dir]   (default: target/wasm32v1-none/release)
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const dir = process.argv[2] ?? "target/wasm32v1-none/release";

// Entries that come from OpenZeppelin's stellar-contracts v0.8.0, not from us.
const INHERITED = {
  payday_vault: ["error:CryptoError"],
  payday_factory: [],
  confidential_usdc: [
    ...["merge", "deposit", "register", "withdraw", "is_spender", "set_spender", "revoke_spender", "confidential_balance", "confidential_transfer", "get_spender_delegation", "confidential_transfer_from"].map((n) => `function:${n}`),
    ...["Merge", "Deposit", "Register", "Transfer", "Withdraw", "AuditorSet", "SetSpender", "VerifierSet", "RevokeSpender", "SpenderTransfer", "AddressAsFieldSet", "UnderlyingAssetSet"].map((n) => `event:${n}`),
    "error:ConfidentialTokenError",
    "error:CryptoError",
    "struct:SpenderDelegation",
    "struct:ConfidentialAccount",
  ],
  demo_faucet: [
    ...["name", "symbol", "approve", "balance", "decimals", "transfer", "allowance", "transfer_from"].map((n) => `function:${n}`),
    ...["Mint", "Approve", "Transfer", "MuxedTransfer"].map((n) => `event:${n}`),
    "error:FungibleTokenError",
  ],
};

const KIND = { function_v0: "function", udt_struct_v0: "struct", udt_union_v0: "union", udt_enum_v0: "enum", udt_error_enum_v0: "error", event_v0: "event" };

let missing = 0;
let checked = 0;
for (const [contract, inherited] of Object.entries(INHERITED)) {
  const wasm = join(dir, `${contract}.wasm`);
  const out = execFileSync("stellar", ["contract", "info", "interface", "--wasm", wasm, "--output", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const entries = JSON.parse(out);
  const names = new Set();
  for (const entry of entries) {
    const [k, v] = Object.entries(entry)[0];
    const kind = KIND[k] ?? k;
    const id = `${kind}:${v.name}`;
    names.add(id);
    if (inherited.includes(id)) continue;
    const need = [[id, v.doc]];
    for (const f of v.fields ?? []) need.push([`${id}.${f.name}`, f.doc]);
    for (const c of v.cases ?? []) need.push([`${id}.${c.name ?? c.tuple?.name ?? c.void_v0?.name ?? "?"}`, c.doc ?? c.void_v0?.doc ?? c.tuple?.doc]);
    for (const p of v.params ?? []) need.push([`${id}.${p.name}`, p.doc]);
    for (const [what, doc] of need) {
      checked++;
      if (!doc || !String(doc).trim()) {
        console.error(`${contract}: ${what} has no doc`);
        missing++;
      }
    }
  }
  for (const id of inherited) {
    if (!names.has(id)) {
      console.error(`${contract}: ${id} is listed as inherited but is not in the interface`);
      missing++;
    }
  }
}
if (missing) {
  console.error(`${missing} problem(s) in the contract interface docs`);
  process.exit(1);
}
console.log(`contract interface docs: ${checked} items we wrote, all documented`);
