import { getBook, setBook, type Book } from "./book.ts";
import { keysWith, readJson, remove } from "./store.ts";
import { Keypair } from "@stellar/stellar-sdk";

export const demoFinished = (b: Book | null): boolean => !!b?.demo?.done && (b.task === "paid" || b.demo.month === b.period);

/** Never an entry of a wallet, or of a temporary account that joined through an invite. */
export function demoKeys(b: Book, visitorSecret: string | undefined, keys: string[]): string[] {
  const own = b.workers.map((w) => w.address);
  if (visitorSecret) own.push(Keypair.fromSecret(visitorSecret).publicKey());
  if (b.company) own.push(b.company.vault);
  return keys.filter((k) => k === "payday.visitor.v1" || k === "payday.view.v1" || (k.startsWith("payday.keep.v1.") && own.some((a) => k.includes(a))));
}

export function clearDemo(): void {
  const b = getBook();
  if (!b || !demoFinished(b)) return;
  const visitor = readJson<{ secret: string }>("session", "payday.visitor.v1");
  for (const k of demoKeys(b, visitor?.secret, keysWith("session", "payday."))) remove("session", k);
  setBook(null);
}
