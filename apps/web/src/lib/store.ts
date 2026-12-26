// Browser storage that never throws. When storage is blocked or full, values
// live in this page's memory instead, so a confirmed transaction is never
// reported as a failure because it could not be written down.
type Area = "local" | "session";
const mem = new Map<string, string>();

function area(a: Area): Storage | null {
  try {
    return a === "local" ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

export function read(a: Area, key: string): string | null {
  const k = `${a}:${key}`;
  if (mem.has(k)) return mem.get(k)!;
  try {
    return area(a)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function write(a: Area, key: string, value: string): void {
  mem.set(`${a}:${key}`, value);
  try {
    area(a)?.setItem(key, value);
  } catch {
    /* kept in memory for this page */
  }
}

export function remove(a: Area, key: string): void {
  mem.delete(`${a}:${key}`);
  try {
    area(a)?.removeItem(key);
  } catch {
    /* nothing stored */
  }
}

export function readJson<T>(a: Area, key: string): T | null {
  const raw = read(a, key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Keys of one storage area that start with `prefix` (for clearing on disconnect). */
export function keysWith(a: Area, prefix: string): string[] {
  const out = new Set<string>();
  for (const k of mem.keys()) if (k.startsWith(`${a}:${prefix}`)) out.add(k.slice(a.length + 1));
  try {
    const s = area(a);
    for (let i = 0; s && i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(prefix)) out.add(k);
    }
  } catch {
    /* none */
  }
  return [...out];
}
