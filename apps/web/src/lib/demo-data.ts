// A finished demo, and clearing its data from this tab. Nothing of a wallet is touched.
import { getBook, setBook, type Book } from "./book.ts";
import { keysWith, readJson, remove } from "./store.ts";
import { Keypair } from "@stellar/stellar-sdk";

/** Every payment of the demo's current month is over, or its demo company is done. */
export const demoFinished = (b: Book | null): boolean => !!b?.demo?.done && (b.task === "paid" || b.demo.month === b.period);

/** The tab's entries that belong to this demo, out of `keys`: its temporary accounts and what they kept. */
export function demoKeys(b: Book, visitorSecret: string | undefined, keys: string[]): string[] {
  const own = b.workers.map((w) => w.address);
  if (visitorSecret) own.push(Keypair.fromSecret(visitorSecret).publicKey());
  if (b.company) own.push(b.company.vault);
  return keys.filter((k) => k === "payday.visitor.v1" || k === "payday.view.v1" || (k.startsWith("payday.keep.v1.") && own.some((a) => k.includes(a))));
}

/** Forgets the finished demo. A running demo stays. */
export function clearDemo(): void {
  const b = getBook();
  if (!b || !demoFinished(b)) return;
  const visitor = readJson<{ secret: string }>("session", "payday.visitor.v1");
  for (const k of demoKeys(b, visitor?.secret, keysWith("session", "payday."))) remove("session", k);
  setBook(null);
}
