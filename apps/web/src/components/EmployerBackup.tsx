// The employer's backup: for temporary accounts the whole payroll of this tab, test keys included;
// for a wallet, the team, salaries and vault state, encrypted with a key from the wallet signature.
import { useEffect } from "react";
import { isEmployerData, type EmployerData } from "../lib/backup.ts";
import { setBook, updateBook, useBook, type Member } from "../lib/book.ts";
import { keepGet, keepPut } from "../lib/keep.ts";
import type { VaultKept } from "../lib/engine.ts";
import type { WalletKeys } from "../lib/keys.ts";
import { useSalariesUnsaved } from "../lib/salary-store.ts";
import { BackupLinks } from "./Backup.tsx";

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
    if ("book" in d) return setBook(d.book);
    updateBook((b) => {
      for (const { name, invite, worker, agreementId, v, rA } of d.team) {
        const m: Member = Object.fromEntries(Object.entries({ name, invite, worker, agreementId, v, rA }).filter(([, x]) => x !== undefined)) as unknown as Member;
        const at = b.team.findIndex((x) => (m.invite && x.invite === m.invite) || (m.agreementId && x.agreementId === m.agreementId));
        if (at < 0) b.team.push(m);
        else b.team[at] = { ...b.team[at]!, ...m };
      }
    });
    if (d.vault && wallet) await keepPut(`vault:${vault}`, d.vault, wallet);
  }
  const unsaved = useSalariesUnsaved();
  const links = <BackupLinks label={label} account={book.employer.address} wallet={wallet} check={(x) => isEmployerData(x, vault, !!wallet)} onLoaded={() => void apply()} />;
  if (!wallet || !unsaved) return links;
  return <span><span className="err small" role="alert" data-testid="salaries-unsaved">This browser couldn't save the salaries. Download a backup, or type them again next time.</span> {links}</span>;
}
