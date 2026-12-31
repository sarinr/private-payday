// What the chain says about the payroll this tab works on, polled.
import { useEffect, useState } from "react";
import { TxFailed, VaultClient, type Agreement, type Commitment, type Item, type Plan, type Run } from "@payday/core";
import { getRpc } from "./rpc.ts";
import { useBook } from "./book.ts";

export interface ChainState {
  agreements: Record<number, Agreement>;
  run: Run | null;
  items: Item[];
  plan: Plan | null;
  commitment: Commitment | null;
  joins: Record<string, string[]>;
  surplus: bigint;
  /** The month the next open_run must use: from the contract, else the earliest active agreement start (first run). */
  nextPeriod: number;
  /** A month was opened before (the contract names the next one). */
  opened: boolean;
  at: number;
}

const hexToBytes = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

/** Only "no such agreement" is an answer. */
const notFound = (e: unknown): null => {
  if (e instanceof TxFailed && e.contractError === 4) return null;
  throw e;
};

/** Throws on any read error: a part that is missing would show the payroll at the wrong step. */
export async function readChain(vault: string, period: number | undefined, agreementIds: number[], invites: string[]): Promise<ChainState> {
  const vc = new VaultClient(await getRpc(), vault);
  const ids = new Set<number>([...agreementIds, ...(await vc.liveAgreements())]);
  const agreements: Record<number, Agreement> = {};
  await Promise.all([...ids].map(async (id) => {
    const a = await vc.agreement(id).catch(notFound);
    if (a) agreements[id] = a;
  }));
  const run = period ? await vc.runOrNull(period) : null;
  const items = run ? await vc.items(period!) : [];
  const [plan, commitment, surplus, next] = await Promise.all([vc.plan(), period ? vc.commitment(period) : Promise.resolve(null), vc.surplus(), vc.nextPeriod()]);
  const starts = Object.values(agreements).filter((a) => a.status === 1).map((a) => Number(a.start_period));
  const nextPeriod = Number(next) || (starts.length ? Math.min(...starts) : 0);
  const joins: Record<string, string[]> = {};
  await Promise.all(invites.map(async (i) => {
    joins[i] = await vc.joins(hexToBytes(i));
  }));
  return { agreements, run, items, plan, commitment, joins, surplus: BigInt(surplus), nextPeriod, opened: Number(next) > 0, at: Date.now() };
}

/** Polls every 5 s (and at once when `nudge` changes). */
export function useChain(nudge = 0): { chain: ChainState | null; error: string | null; refresh: () => void } {
  const book = useBook();
  const [chain, setChain] = useState<ChainState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const vault = book?.company?.vault;
  const period = book?.period;
  const ids = (book?.team ?? []).map((m) => m.agreementId).filter((x): x is number => !!x).join(",");
  const invites = (book?.team ?? []).map((m) => m.invite).filter((x): x is string => !!x).join(",");
  useEffect(() => {
    if (!vault) return;
    let live = true;
    const load = () =>
      readChain(vault, period, ids ? ids.split(",").map(Number) : [], invites ? invites.split(",") : []).then(
        (c) => {
          if (live) {
            setChain(c);
            setError(null);
          }
        },
        (e) => live && setError(String((e as Error).message)),
      );
    void load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [vault, period, ids, invites, nudge, tick]);
  return { chain, error, refresh: () => setTick((n) => n + 1) };
}
