// The vault checks payday plans with the verifier, auditor registry and token
// address field the factory was given. The token uses its own stored ones and
// has no getter, so they are read from its ledger entry and compared: if they
// differed, a plan could be armed and then never be payable.
import { FactoryClient } from "./vault.ts";
import { hex } from "./curve.ts";
import type { Rpc } from "./chain.ts";

export interface TokenWiring {
  verifier: string;
  auditors: string;
  addrF: string;
  underlying: string;
}

/** The token's stored verifier, auditor registry, address field and underlying asset. */
export async function readTokenWiring(rpc: Pick<Rpc, "instanceStorage">, token: string): Promise<TokenWiring> {
  const s = await rpc.instanceStorage(token);
  const f = s.get('["AddressAsField"]');
  return {
    verifier: String(s.get('["Verifier"]')),
    auditors: String(s.get('["Auditor"]')),
    addrF: f instanceof Uint8Array ? hex(f) : String(f),
    underlying: String(s.get('["UnderlyingAsset"]')),
  };
}

/** Problems between a 0.2 factory and its token; empty when they match. */
export function wiringProblems(
  token: TokenWiring,
  factory: { config: { token: string; usdc: string; auditors: string }; checks: { verifier: string; addr_f: Uint8Array } },
  expectedToken: string,
): string[] {
  const p: string[] = [];
  if (factory.config.token !== expectedToken) p.push(`factory points at token ${factory.config.token}, not ${expectedToken}`);
  if (factory.checks.verifier !== token.verifier) p.push(`factory gives vaults verifier ${factory.checks.verifier}; the token uses ${token.verifier}`);
  if (factory.config.auditors !== token.auditors) p.push(`factory gives vaults auditor registry ${factory.config.auditors}; the token uses ${token.auditors}`);
  if (hex(factory.checks.addr_f) !== token.addrF) p.push(`factory's token address field ${hex(factory.checks.addr_f)} differs from the token's ${token.addrF}`);
  if (factory.config.usdc !== token.underlying) p.push(`factory's asset ${factory.config.usdc} differs from the token's ${token.underlying}`);
  return p;
}

/** Reads both sides and compares. Throws only on read errors. */
export async function checkFactoryWiring(rpc: Rpc, factoryId: string, token: string): Promise<string[]> {
  const f = new FactoryClient(rpc, factoryId);
  const [config, checks, wiring] = await Promise.all([f.config(), f.factoryChecks(), readTokenWiring(rpc, token)]);
  return wiringProblems(wiring, { config, checks }, token);
}
