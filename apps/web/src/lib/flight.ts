// One run per key in this tab, whatever mounts or remounts: a second start
// of the same work attaches to the running one and follows its progress.
// Work that outlives its component (a page change, a remount) keeps running
// here and is never started twice.
type Step = (s: string) => void;
interface Flight {
  promise: Promise<void>;
  step: string;
  subs: Set<Step>;
}

const flights = new Map<string, Flight>();

export function flying(key: string): boolean {
  return flights.has(key);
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
    fl.promise = (async () => fn(say))().finally(() => flights.delete(key));
    f = fl;
  } else if (f.step) step(f.step);
  const mine = f;
  mine.subs.add(step);
  return mine.promise.finally(() => mine.subs.delete(step));
}
