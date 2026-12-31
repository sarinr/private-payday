// A signed plan's payments, kept until payday is set: without them nobody can finish the plan. Anyone may
// upload them, so they are as good as public: no salary, key or r_a.
import { planHash, type Plan } from "@payday/core";
import { getBook, type Book } from "./book.ts";
import { readJson, remove, write } from "./store.ts";

export type PlanData = NonNullable<Book["plan"]>;
const slot = (vault: string, period: number) => `payday.plan.v1.${vault}.${period}`;

/** Only a wallet employer can come back in a new tab; temporary accounts live in this one. */
const kept = (b: Book | null): b is Book => !!b?.company && b.mode === "wallet" && !b.employer.secret;

export function savePlan(period: number, p: PlanData) {
  const b = getBook();
  if (!kept(b)) return;
  const s = p.signed;
  write("local", slot(b.company!.vault, period), JSON.stringify({ ids: p.ids, data: p.data, deltas: p.deltas, ...(s ? { signed: { hash: s.hash, until: s.until, period: s.period } } : {}) }));
}
export const loadPlan = (vault: string, period: number) => readJson<PlanData>("local", slot(vault, period));
export const dropPlan = (vault: string, period: number) => remove("local", slot(vault, period));

const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface Upload {
  index: number;
  transferData: Uint8Array;
  delta: bigint;
}

/** The payments the chain still needs, from this browser; null when it does not have all of them. */
export async function missingUploads(vault: string, plan: Plan): Promise<Upload[] | null> {
  const need = plan.hashes.map((_, i) => i).filter((i) => !(plan.uploaded & (1 << i)));
  const sources = [getBook()?.plan, loadPlan(vault, plan.period)].filter((x): x is PlanData => !!x);
  const out: Upload[] = [];
  for (const index of need) {
    let hit: Upload | undefined;
    for (const s of sources) {
      if (!s.data[index] || !s.deltas[index]) continue;
      const u = { index, transferData: unb64(s.data[index]), delta: BigInt(`0x${s.deltas[index]}`) };
      if (Buffer.from(await planHash(u.transferData, u.delta)).equals(Buffer.from(plan.hashes[index]!))) hit = u;
    }
    if (!hit) return null;
    out.push(hit);
  }
  return out;
}
