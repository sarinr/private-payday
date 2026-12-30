// What a wallet says about itself without opening a popup, and what that means for the connected account.
// An extension gives access per account, network and site. For an account that has not approved this site,
// and for a locked wallet, it answers with an empty address, and its "is allowed" is false for both.
export const TESTNET = "Test SDF Network ; September 2015";

/** Silent questions to a wallet. None may open a popup. */
export interface Probe {
  /** The extension is there and answers. */
  answers(): Promise<boolean>;
  /** The current account; empty (or an error) when the wallet does not give it. */
  address(): Promise<string>;
  network(): Promise<string | undefined>;
}

/** The parts of a Stellar Wallets Kit module used here. */
interface KitModule {
  isAvailable(): Promise<boolean>;
  getAddress(o?: { skipRequestAccess?: boolean }): Promise<{ address: string }>;
  getNetwork(): Promise<{ networkPassphrase: string }>;
  onChange?: unknown;
}

/**
 * How to ask any Kit module without a popup, from the Kit's interface alone; null when it can't be asked.
 * The Kit's own events and `StellarWalletsKit.getAddress` answer from the Kit's memory, not from the wallet.
 * A module with `onChange` tells its changes itself. One whose getAddress takes no options can't skip its
 * access popup, so it is checked at its first signature.
 */
export function silentProbe(m: KitModule): Probe | null {
  if (m.onChange || m.getAddress.length === 0) return null;
  return {
    answers: () => m.isAvailable(),
    address: async () => (await m.getAddress({ skipRequestAccess: true })).address,
    network: async () => (await m.getNetwork()).networkPassphrase,
  };
}

export interface Seen {
  address?: string;
  network?: string;
  /** The wallet answers but gives no address: locked, or an account that has not approved this site. */
  noaccess?: boolean;
}

/** An extension that restarts may never answer a question it was asked: give up after `ms`. */
const within = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => (t = setTimeout(() => no(new Error("no answer")), ms)))]).finally(() => clearTimeout(t));
};

/**
 * Asks once, or twice when no address comes back: the wallet's API also gives an empty address when it was
 * only slow. Null when the wallet does not answer at all, which says nothing about the account.
 */
export async function look(asked: Probe, pause = 300, limit = 4000): Promise<Seen | null> {
  const p: Probe = { answers: () => within(asked.answers(), limit), address: () => within(asked.address(), limit), network: () => within(asked.network(), limit) };
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((r) => setTimeout(r, pause));
    if (!(await p.answers().catch(() => false))) return null;
    const address = await p.address().catch(() => "");
    if (address) return { address, network: await p.network().catch(() => undefined) };
  }
  if (!(await p.answers().catch(() => false))) return null;
  const network = await p.network().catch(() => undefined);
  // Access is per network too: on another network the address is empty for that reason.
  return network && network !== TESTNET ? { network } : { network, noaccess: true };
}

export type Standing = "ok" | "other" | "network" | "noaccess";

/** The connected account's standing, or null when `s` says nothing about it. */
export function standing(connected: string, s: Seen): Standing | null {
  if (s.noaccess) return "noaccess";
  if (s.address && s.address !== connected) return "other";
  if (s.network && s.network !== TESTNET) return "network";
  return s.address ? "ok" : null;
}

/** Looks every `every` ms, on focus and when the page is shown again; never twice at the same time. */
export function watch(p: () => Probe | null, cb: (s: Seen) => void, every = 3000): () => void {
  let busy = false;
  let live = true;
  const ask = async () => {
    const probe = p();
    if (busy || !probe || document.hidden) return;
    busy = true;
    const s = await look(probe).catch(() => null);
    busy = false;
    if (live && s) cb(s);
  };
  const go = () => void ask();
  const t = setInterval(go, every);
  window.addEventListener("focus", go);
  document.addEventListener("visibilitychange", go);
  return () => {
    live = false;
    clearInterval(t);
    window.removeEventListener("focus", go);
    document.removeEventListener("visibilitychange", go);
  };
}
