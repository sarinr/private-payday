// One run per key in this tab: a second start of the same work, or a remount, attaches to the running
// one. Work that outlives its component is never started twice.
import { useSyncExternalStore } from "react";

type Step = (s: string) => void;
interface Flight {
  promise: Promise<void>;
  step: string;
  subs: Set<Step>;
}

const flights = new Map<string, Flight>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => w());

export function flying(key: string): boolean {
  return flights.has(key);
}

/** True while any such work runs in this tab. */
export function useFlying(): boolean {
  return useSyncExternalStore(
    (cb) => {
      watchers.add(cb);
      return () => watchers.delete(cb);
    },
    () => flights.size > 0,
  );
}

/** Runs `fn` under `key`, or joins the run already going; `step` receives its progress either way. */
export function shared(key: string, step: Step, fn: (step: Step) => Promise<void>): Promise<void> {
  let f = flights.get(key);
  if (!f) {
    const fl: Flight = { promise: Promise.resolve(), step: "", subs: new Set() };
    const say = (s: string) => {
      fl.step = s;
      for (const cb of fl.subs) cb(s);
    };
    flights.set(key, fl);
    changed();
    fl.promise = (async () => fn(say))().finally(() => {
      flights.delete(key);
      changed();
    });
    f = fl;
  } else if (f.step) step(f.step);
  const mine = f;
  mine.subs.add(step);
  return mine.promise.finally(() => mine.subs.delete(step));
}
