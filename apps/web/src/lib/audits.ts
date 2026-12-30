// The access files an auditor opened. In memory only: a reload asks for the files again.
import { useSyncExternalStore } from "react";
import type { Access } from "./access-file.ts";
import { onDisconnect } from "./wallet.ts";

let open: Access[] = [];
const subs = new Set<() => void>();
const set = (a: Access[]) => {
  open = a;
  subs.forEach((s) => s());
};
export const addAudit = (a: Access) => set([...open.filter((x) => x.vault !== a.vault), a]);
export function useAudits(): Access[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => open,
  );
}
onDisconnect(() => set([]));
