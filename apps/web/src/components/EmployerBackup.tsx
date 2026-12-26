// The employer's backup: for temporary accounts the whole payroll of this tab
// (its test keys included, said first); for a wallet, encrypted with a key
// from the wallet signature, the team (names, invites, salaries) and the
// vault's kept opening. Loading it brings them back into this browser.
import { useEffect } from "react";
import { getBook, setBook, updateBook, useBook, type Book } from "../lib/book.ts";
import { keepGet, keepPut } from "../lib/keep.ts";
import type { VaultKept } from "../lib/engine.ts";
import type { WalletKeys } from "../lib/keys.ts";
import { BackupLinks } from "./Backup.tsx";

interface EmployerData {
  book?: Book;
  team?: Book["team"];
  vault?: VaultKept | null;
}

export function EmployerBackup({ wallet }: { wallet?: WalletKeys | null }) {
  const book = useBook()!;
  const vault = book.company!.vault;
  const label = `employer:${vault}`;
  // Keep the snapshot the backup is made from up to date.
  useEffect(() => {
    void (async () => {
      const data: EmployerData = wallet ? { team: book.team, vault: await keepGet<VaultKept>(`vault:${vault}`, wallet) } : { book };
      await keepPut(label, data, wallet);
    })();
  }, [book, wallet, vault, label]);
  async function apply() {
    const d = await keepGet<EmployerData>(label, wallet);
    if (!d) return;
    if (d.book && d.book.company?.vault === vault) setBook(d.book);
    if (d.team) {
      updateBook((b) => {
        for (const m of d.team!) {
          const t = b.team.find((x) => (m.invite && x.invite === m.invite) || (m.agreementId && x.agreementId === m.agreementId));
          if (t) Object.assign(t, m);
          else b.team.push(m);
        }
      });
    }
    if (d.vault && wallet) await keepPut(`vault:${vault}`, d.vault, wallet);
    void getBook();
  }
  return <BackupLinks label={label} account={book.employer.address} wallet={wallet} onLoaded={() => void apply()} />;
}
