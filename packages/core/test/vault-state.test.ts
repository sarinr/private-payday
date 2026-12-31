// Strangers send a vault transfers and deposits around funding and paydays: its balance still opens, exactly.
import { check } from "./harness.ts";
import { Chain } from "./vault-chain.ts";
import { BalanceUnknown } from "../src/history.ts";
import type { Opening } from "../src/payment.ts";

const same = (a: Opening | undefined, b: Opening) => !!a && a.v === b.v && a.r === b.r;

for (const [name, extra] of [["transfer", (c: Chain) => c.sendIn(3n)], ["deposit", (c: Chain) => c.deposit(3n)]] as const) {
  const c = new Chain();
  extra(c);
  c.fund(500n);
  const first = await c.read();
  check(`a stranger's ${name} before funding: the balance opens with it`, same(first.state, c.spendable) && first.state.v === 503n);
  extra(c);
  const second = await c.read(first);
  check(`a stranger's ${name} after funding waits apart`, second.state.v === 503n && second.receiving?.v === 3n);
  check("the same without a saved state", same((await c.read()).state, c.spendable));
  const end = c.pay(second.state, 500n);
  extra(c);
  c.fund(500n);
  const next = await c.read(second, [end]);
  check(`a stranger's ${name} between two months: the next month opens`, same(next.state, c.spendable) && next.state.v === 509n && next.receiving?.v === 0n);

  // A state saved by v0.3.0 while the stranger's money was waiting has no "receiving".
  check("a v0.3.0 state opens the next month", same((await c.read({ state: second.state, ledger: second.ledger })).state, c.spendable));
}

{
  // The next month is prepared more than 7 days after payday: RPC keeps only the new funding.
  const c = new Chain();
  c.fund(500n);
  c.sendIn(3n);
  const saved = await c.read();
  const end = c.pay(saved.state, 400n);
  c.oldest = c.ledger + 1;
  c.fund(700n);
  check("after RPC dropped the payday, the kept states open the next month", same((await c.read(saved, [end])).state, c.spendable) && c.spendable.v === 803n);
  const lost = await c.read({ state: saved.state, ledger: saved.ledger }).then(() => "read", (e) => (e instanceof BalanceUnknown ? "unknown" : String(e)));
  check("with neither it is unknown, never a wrong balance", lost === "unknown");
}
{
  // Extra money whose event is gone: what can be spent is known, what waits is not.
  const c = new Chain();
  c.sendIn(3n);
  c.oldest = 2;
  c.ledger = 5;
  const s = await c.read();
  check("received money that can't be opened stays unknown and blocks nothing until it is merged", s.state.v === 0n && s.receiving === undefined);
}
{
  const c = new Chain();
  c.sendIn(3n);
  const seen = await c.read();
  c.ledger = 200_000;
  c.oldest = 100_000;
  const later = await c.read(seen);
  check("a transfer read in time still opens after RPC dropped it", same(later.receiving, c.receiving) && later.receiving!.v === 3n);
  c.fund(500n);
  check("and so does the funding that merges it", same((await c.read(later)).state, c.spendable));
}
