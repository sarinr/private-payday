// "Give an auditor access": an encrypted file with the company auditor key and the saved payments.
import { useState } from "react";
import { hex, toBytes32 } from "@payday/core";
import { MIN_PASSWORD, writeAccessFile } from "../lib/access-file.ts";
import { useActors } from "../lib/actors.tsx";
import { useBook } from "../lib/book.ts";
import { dep } from "../lib/engine.ts";
import { useJob } from "../lib/job.ts";
import { syncRecords } from "../lib/records.ts";
import { getRpc } from "../lib/rpc.ts";
import { download } from "../lib/session.ts";
import { Btn, Panel } from "./kit.tsx";

export function AuditorAccess() {
  const book = useBook()!;
  const actors = useActors();
  const job = useJob("auditor-access");
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [saved, setSaved] = useState(false);
  const company = book.company!;
  if (!open) {
    return <Panel title="Give an auditor access" testid="auditor-access" foot="They need no wallet." action={<Btn kind="quiet" onClick={() => setOpen(true)} testid="access-open">Make an access file</Btn>}>
      <p className="soft">A file with a password lets them read every payment of this company.</p>
    </Panel>;
  }
  const make = () =>
    job.run("Collecting this company's payments…", async (step) => {
      const keys = actors.walletKeys!;
      const d = dep();
      const records = await syncRecords(await getRpc(), company.vault, d.contracts.token, keys);
      step("Encrypting the file…");
      const text = await writeAccessFile({ network: d.network.passphrase, factory: d.contracts.factory, vault: company.vault, token: d.contracts.token, company: company.name, auditorId: company.auditorId, auditorKey: hex(toBytes32(await keys.companyAuditor(company.vault))), records }, password);
      download(`payday-auditor-${company.vault.slice(0, 6)}.json`, text);
      setPassword("");
      setAgreed(false);
      setSaved(true);
    }, { long: true });
  const shown = actors.locked && (actors.unlockJob?.busy || actors.unlockJob?.problem) ? actors.unlockJob : job;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void make(); }}>
      <Panel
        title="Give an auditor access"
        testid="auditor-access"
        job={shown}
        foot={saved ? <span data-testid="access-saved">File saved. Send the password separately. The auditor opens the file at {location.host}/auditor.</span> : "Send the password separately from the file."}
        action={actors.locked ? <Btn onClick={actors.unlock} loading={!!actors.unlockJob?.busy} wallet testid="access-unlock">Unlock my payroll</Btn> : <Btn type="submit" loading={!!job.busy} disabled={!agreed || password.length < MIN_PASSWORD} testid="access-download">Download the file</Btn>}
      >
        <p><b className="warn-t">Anyone with this file and its password can read every salary this company pays, including future ones. It can't move money. You can't cancel this access later.</b></p>
        {!actors.locked && (
          <>
            <label className="lbl" htmlFor="access-pw">Password for the file, at least {MIN_PASSWORD} characters</label>
            <input id="access-pw" className="inp" type="password" autoComplete="new-password" value={password} onChange={(e) => { setPassword(e.target.value); setSaved(false); }} data-testid="access-password" />
            <div className="radios"><label><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="access-agree" /> I understand that I can't take this access back</label></div>
          </>
        )}
      </Panel>
    </form>
  );
}
