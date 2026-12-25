// Factory checks vs the token's stored wiring: wrong verifier, registry, addr_f.
import { wiringProblems, readTokenWiring } from "../src/index.ts";
import { check } from "./harness.ts";

const F = new Uint8Array(32).fill(9);
const token = await readTokenWiring(
  { instanceStorage: async () => new Map<string, unknown>([['["Verifier"]', "VER"], ['["Auditor"]', "AUD"], ['["AddressAsField"]', F], ['["UnderlyingAsset"]', "USD"]]) } as never,
  "TOK",
);
const ok = { config: { token: "TOK", usdc: "USD", auditors: "AUD" }, checks: { verifier: "VER", addr_f: F } };
check("matching factory and token: no problems", wiringProblems(token, ok, "TOK").length === 0);
check("wrong verifier is a problem", /verifier/.test(wiringProblems(token, { ...ok, checks: { ...ok.checks, verifier: "X" } }, "TOK").join()));
check("wrong auditor registry is a problem", /auditor registry/.test(wiringProblems(token, { ...ok, config: { ...ok.config, auditors: "X" } }, "TOK").join()));
check("wrong addr_f is a problem", /address field/.test(wiringProblems(token, { ...ok, checks: { ...ok.checks, addr_f: new Uint8Array(32).fill(1) } }, "TOK").join()));
check("factory on another token is a problem", /points at token/.test(wiringProblems(token, ok, "OTHER").join()));
