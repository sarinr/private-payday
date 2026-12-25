// One long step at a time: its progress text and its problem, for the screen.
import { useCallback, useState } from "react";
import { explain, type Problem } from "./errors.ts";

export function useJob() {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const run = useCallback(async (first: string, fn: (step: (s: string) => void) => Promise<void>) => {
    setProblem(null);
    setBusy(first);
    try {
      await fn(setBusy);
      return true;
    } catch (e) {
      setProblem(explain(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, problem, run, clear: () => setProblem(null) };
}
