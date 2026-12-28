// Stellar RPC as it answers after it has deleted old events (about 7 days):
// the real RPC, with every event before a cut-off ledger removed.
import type { BrowserContext } from "@playwright/test";

/**
 * Answers from RPC as if it had already deleted every event before the
 * cut-off, once `cut.at` is set. Registered when the context is created:
 * adding interception later waits on the prover's idle worker threads.
 */
export async function forgetBefore(ctx: BrowserContext, cut: { at: number }) {
  await ctx.route("https://soroban-testnet.stellar.org/**", async (route) => {
    try {
      const req = route.request();
      let body: { method?: string } | null = null;
      try {
        body = req.method() === "POST" ? (JSON.parse(req.postData() ?? "") as { method?: string }) : null;
      } catch {
        body = null;
      }
      if (!cut.at || (body?.method !== "getEvents" && body?.method !== "getHealth")) return await route.continue();
      const cutoff = cut.at;
      const res = await route.fetch();
      const j = (await res.json()) as { result?: { oldestLedger?: number; events?: { ledger: number }[] } };
      if (j.result) {
        j.result.oldestLedger = Math.max(Number(j.result.oldestLedger ?? 0), cutoff);
        if (j.result.events) j.result.events = j.result.events.filter((e) => Number(e.ledger) >= cutoff);
      }
      await route.fulfill({ response: res, json: j });
    } catch {
      // The request may already be gone (a reload aborted it): never wait on it.
      void route.continue().catch(() => undefined);
    }
  });
}

export async function latestLedger(): Promise<number> {
  const r = await fetch("https://soroban-testnet.stellar.org", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }) });
  return ((await r.json()) as { result: { sequence: number } }).result.sequence;
}
