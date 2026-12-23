// Checks before a demo run: is testnet up, and what will the run cost now?
//
// Testnet rent rises steeply when the network's stored state passes its size
// target. The demo prices a small state write, scales the costs measured at a
// normal price, tops up the employer if its margin is short, and stops with a
// clear message when a transaction would exceed the per-transaction fee cap or
// the run would cost more than the accounts can be funded with.
import { Contract, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import { Rpc, sc, type Deployment } from "@payday/core";
import { actor, friendbot, type Actor, type Ctx } from "./payroll.ts";

/** Fees measured on 23 December 2026 (normal rent), in stroops. */
export const BASELINE = {
  /** Simulated resource fee of the probe: a 10-unit test-dollar mint that creates a balance entry. */
  probe: 122_101n,
  employer: 6_350_463n,
  worker: 168_871n,
  /** Largest single transaction of the demo (open_run with 5 agreements). */
  maxTx: 1_374_175n,
};

/** Friendbot funds a new account with 10,000 XLM. */
export const FRIENDBOT_XLM = 10_000_0000000n;
/** Transaction fees are a uint32 of stroops: at most 429.4967295 XLM. */
export const FEE_CAP = 4_294_967_295n;
/** Run only if every estimate, times this margin, fits. */
export const MARGIN = 3n;
/** Extra friendbot accounts merged into the employer at most. */
export const MAX_TOP_UPS = 4;

export class DemoStop extends Error {}

export const xlmStr = (s: bigint) => `${(Number(s) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 2 })} XLM`;

export interface Preflight {
  probeFee: bigint;
  scale: number;
  estimate: { employer: bigint; worker: bigint; maxTx: bigint; total: bigint };
  topUps: number;
}

export async function checkNetwork(rpc: Rpc): Promise<void> {
  let health: { status?: string; latestLedger?: number };
  try {
    health = (await rpc.server.getHealth()) as typeof health;
  } catch (e) {
    throw new DemoStop(`Stellar testnet RPC (${rpc.url}) is not reachable: ${(e as Error).message}. Try again later.`);
  }
  if (health.status !== "healthy") {
    throw new DemoStop(`Stellar testnet RPC reports status "${health.status}". Try again later.`);
  }
  const a = await rpc.latestLedger();
  await new Promise((r) => setTimeout(r, 7_000));
  const b = await rpc.latestLedger();
  if (b <= a) throw new DemoStop("Stellar testnet is not closing ledgers (it may be down or resetting). Try again later.");
}

/** Prices a small state write as `payer` (simulation only, nothing is submitted). */
export async function probeFee(rpc: Rpc, dep: Deployment, payer: string): Promise<bigint> {
  const op = new Contract(dep.contracts.underlying).call("mint", sc.addr(payer), sc.i128(10n));
  const sim = await rpc.simulate(op, payer);
  return BigInt(sim.minResourceFee);
}

export function estimate(probe: bigint, baselineProbe: bigint) {
  const scale = baselineProbe > 0n ? Number(probe) / Number(baselineProbe) : 1;
  const k = (x: bigint) => BigInt(Math.ceil(Number(x) * Math.max(scale, 1)));
  const employer = k(BASELINE.employer);
  const worker = k(BASELINE.worker);
  return { scale, estimate: { employer, worker, maxTx: k(BASELINE.maxTx), total: employer + 5n * worker } };
}

/**
 * Runs before anything is spent beyond the employer's friendbot funding.
 * Throws DemoStop with a plain message when the demo should not start.
 */
export async function preflight(ctx: Ctx, employer: Actor): Promise<Preflight> {
  const probe = await probeFee(ctx.rpc, ctx.dep, employer.address);
  const { scale, estimate: est } = estimate(probe, BASELINE.probe);
  ctx.log(`Fee check: rent is ${scale <= 1.5 ? "normal" : `${scale.toFixed(1)}× the normal price`}; estimated cost ${xlmStr(est.total)} (employer ${xlmStr(est.employer)}, each worker ${xlmStr(est.worker)})`);

  if (est.maxTx * MARGIN > FEE_CAP) {
    throw new DemoStop(
      `Testnet is too expensive right now: one demo transaction would cost about ${xlmStr(est.maxTx)}, ` +
        `and a transaction can pay at most ${xlmStr(FEE_CAP)}. Testnet rent rises when its stored state passes its size target; try again later.`,
    );
  }
  if (est.worker * MARGIN > FRIENDBOT_XLM) {
    throw new DemoStop(`Testnet is too expensive right now: each worker would need about ${xlmStr(est.worker)}. Try again later.`);
  }
  const balance = (await ctx.rpc.xlmBalance(employer.address)) ?? 0n;
  const need = est.employer * MARGIN;
  let topUps = 0;
  if (need > balance) {
    topUps = Number((need - balance) / (FRIENDBOT_XLM - 2_0000000n)) + 1;
    if (topUps > MAX_TOP_UPS) {
      throw new DemoStop(`Testnet is too expensive right now: the employer would need about ${xlmStr(need)}, more than friendbot can fund. Try again later.`);
    }
    ctx.log(`Topping up the employer with ${topUps} more friendbot account(s)...`);
    for (let i = 0; i < topUps; i++) {
      const helper = actor();
      await friendbot(ctx, helper.kp);
      await ctx.rpc.sendClassic(helper.signer, Operation.accountMerge({ destination: employer.address }), "top up employer");
    }
  }
  return { probeFee: probe, scale, estimate: est, topUps };
}

export { Keypair, xdr };
