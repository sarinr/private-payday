// Which role a temporary-account payroll is viewed as: the employer, one of
// the workers, or the auditor. Kept in this tab only.
import { useSyncExternalStore } from "react";
import { read, write } from "./store.ts";
import { clearProblem } from "./problem.ts";

export type View = "employer" | "auditor" | `worker:${number}`;
const KEY = "payday.view.v1";
const subs = new Set<() => void>();
let cur: View = (read("session", KEY) as View | null) ?? "employer";

export function setView(v: View) {
  if (v !== cur) clearProblem();
  cur = v;
  write("session", KEY, v);
  for (const s of subs) s();
}
export function getView(): View {
  return cur;
}
export function useView(): View {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => cur,
  );
}
export const viewName = (v: View) => (v === "employer" ? "Employer" : v === "auditor" ? "Auditor" : `Worker ${Number(v.split(":")[1]) + 1}`);
export const workerIndex = (v: View) => (v.startsWith("worker:") ? Number(v.split(":")[1]) : -1);
