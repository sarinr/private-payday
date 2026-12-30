export const results = { pass: 0 };
/** One named check; a failure throws, so the run stops with a non-zero exit code. */
export async function t(name: string, fn: () => unknown) {
  await fn();
  results.pass++;
  console.log(`  ✓ ${name}`);
}

const mem = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
  };
};
Object.assign(globalThis, { localStorage: mem(), sessionStorage: mem() });
