// One error at a time for the whole app, shown in the panel where the action
// happened. It clears when any action starts, on close, and when the page,
// step, role or wallet changes.
import { useSyncExternalStore } from "react";
import type { Problem } from "./errors.ts";

export interface Shown {
  scope: string;
  p: Problem;
  retry?: () => void;
}

let cur: Shown | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());

export function showProblem(s: Shown) {
  cur = s;
  emit();
}

/** Clears the error (only the one for `scope`, when given). */
export function clearProblem(scope?: string) {
  if (!cur || (scope && cur.scope !== scope)) return;
  cur = null;
  emit();
}

export function useProblem(scope: string): Shown | null {
  const s = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => cur,
  );
  return s && s.scope === scope ? s : null;
}
