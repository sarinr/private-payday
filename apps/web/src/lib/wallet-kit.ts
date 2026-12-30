// Stellar Wallets Kit 2.8.0 (Creit Tech, MIT) with its own picker, in this site's colours.
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { Networks, type ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";
import { activeAddress, closeEvent } from "@creit.tech/stellar-wallets-kit/state";
import { VarialModule } from "@creit.tech/stellar-wallets-kit/modules/varial";
import { xBullModule } from "@creit.tech/stellar-wallets-kit/modules/xbull";
import { HanaModule } from "@creit.tech/stellar-wallets-kit/modules/hana";
import { BitgetModule } from "@creit.tech/stellar-wallets-kit/modules/bitget";
import { CactusLinkModule } from "@creit.tech/stellar-wallets-kit/modules/cactuslink";
import { DcentModule } from "@creit.tech/stellar-wallets-kit/modules/dcent";
import { FordefiModule } from "@creit.tech/stellar-wallets-kit/modules/fordefi";
import { KleverModule } from "@creit.tech/stellar-wallets-kit/modules/klever";
import { OneKeyModule } from "@creit.tech/stellar-wallets-kit/modules/onekey";
import { ScopulyModule } from "@creit.tech/stellar-wallets-kit/modules/scopuly";
import { NETWORK_PASSPHRASE, WalletError, type SavedWallet, type WalletAdapter, type WalletCheck } from "./wallet.ts";
import { look, silentProbe, standing, watch, type Probe } from "./wallet-watch.ts";

/** Night shift, the site's only colour scheme. */
const THEME = {
  background: "#182346",
  "background-secondary": "#0f1833",
  "foreground-strong": "#eaf0ff",
  foreground: "#eaf0ff",
  "foreground-secondary": "#a9b6da",
  primary: "#8ea9ff",
  "primary-foreground": "#0f1833",
  transparent: "rgba(0, 0, 0, 0)",
  lighter: "#202d58",
  light: "#26346a",
  "light-gray": "#33416d",
  gray: "#5f6d99",
  danger: "#ff9a90",
  border: "#33416d",
  shadow: "0 0 0 1.5px #eaf0ff",
  "border-radius": "3px",
  "font-family": '"Archivo Variable", Archivo, system-ui, sans-serif',
};

const KIT_ADDRESS = "@StellarWalletsKit/activeAddress";
const KIT_MODULE = "@StellarWalletsKit/selectedModuleId";

function selectedId(): string | undefined {
  try {
    return StellarWalletsKit.selectedModule.productId;
  } catch {
    return undefined;
  }
}

function fail(e: unknown): never {
  const m = String((e as { message?: string })?.message ?? e);
  // Closing the wallet picker is not an error.
  if (/closed the modal/i.test(m)) throw new WalletError("The wallet picker was closed.", "cancelled");
  if (/reject|denied|declin|cancel|user closed/i.test(m)) throw new WalletError("You declined. Nothing was sent.", "rejected");
  if (/locked/i.test(m)) throw new WalletError("Your wallet is locked.", "locked");
  if (/not (installed|available|connected)|no wallet|is not open/i.test(m)) throw new WalletError("The wallet is not available in this browser.", "unavailable");
  throw new WalletError(`The wallet reported: ${m.slice(0, 160)}`, "other");
}

export function kitAdapter(): WalletAdapter {
  // Kit wallets that sign transactions and messages, pass the network on, and need no outside project id or relay.
  // Left out: WalletConnect, Ledger, Trezor, HOT, MetaMask, Albedo, Rabet, LOBSTR (drops the network), GHOSTSIG (popup only).
  const modules = [new VarialModule(), new xBullModule(), new HanaModule(), new BitgetModule(), new CactusLinkModule(), new DcentModule(), new FordefiModule(), new KleverModule(), new OneKeyModule(), new ScopulyModule()];
  // The Kit's own logos, saved in this site (the CSP allows images from 'self' only).
  for (const m of modules) Object.defineProperty(m, "productIcon", { value: `/wallet-icons/${m.productId.toLowerCase()}.${m.productId === "dcent" ? "svg" : "png"}` });
  // xBull's module falls back to xBull's web wallet in a popup, which this page's
  // cross-origin isolation cuts off: offer xBull only when its extension is there.
  const xbull = modules.find((m) => m.productId === "xbull")!;
  Object.defineProperty(xbull, "isAvailable", { value: async () => !!(window as { xBullSDK?: unknown }).xBullSDK });
  StellarWalletsKit.init({ modules, network: Networks.TESTNET, theme: THEME, authModal: { showInstallLabel: true, hideUnsupportedWallets: false } });
  const byId = (id: string) => modules.find((m) => m.productId === id);
  const selected = () => {
    const id = selectedId();
    return id ? byId(id) : undefined;
  };
  const probeOf = (id: string | undefined): Probe | null => {
    const m = id ? byId(id) : undefined;
    return m ? silentProbe(m) : null;
  };
  return {
    saved(): SavedWallet | null {
      try {
        const id = localStorage.getItem(KIT_MODULE);
        const address = localStorage.getItem(KIT_ADDRESS);
        const m = id ? byId(id) : undefined;
        return m && address ? { id: m.productId, name: m.productName, address } : null;
      } catch {
        return null;
      }
    },
    async pick() {
      // While the picker is open: Escape closes it, Tab stays inside it, and focus goes back afterwards.
      const before = document.activeElement as HTMLElement | null;
      const focusable = (root: Element) => [...root.querySelectorAll<HTMLElement>("button, a[href], input, [tabindex]:not([tabindex='-1'])")].filter((x) => !x.hasAttribute("disabled"));
      const onKey = (e: KeyboardEvent) => {
        const root = document.querySelector(".stellar-wallets-kit");
        if (!root) return;
        if (e.key === "Escape") {
          e.preventDefault();
          closeEvent.next();
        } else if (e.key === "Tab") {
          const f = focusable(root);
          if (!f.length) return;
          const i = f.indexOf(document.activeElement as HTMLElement);
          if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1]!.focus(); }
          else if (!e.shiftKey && (i === -1 || i === f.length - 1)) { e.preventDefault(); f[0]!.focus(); }
        }
      };
      document.addEventListener("keydown", onKey, true);
      const ready = setInterval(() => {
        const root = document.querySelector(".stellar-wallets-kit");
        if (!root) return;
        clearInterval(ready);
        root.setAttribute("role", "dialog");
        root.setAttribute("aria-modal", "true");
        root.setAttribute("aria-label", "Connect a wallet");
        focusable(root)[0]?.focus();
      }, 30);
      try {
        const { address } = await StellarWalletsKit.authModal();
        const m = StellarWalletsKit.selectedModule;
        return { id: m.productId, name: m.productName, address };
      } catch (e) {
        fail(e);
      } finally {
        clearInterval(ready);
        document.removeEventListener("keydown", onKey, true);
        before?.focus?.();
      }
    },
    async check(w): Promise<WalletCheck> {
      const m = byId(w.id);
      if (!m) return "missing";
      StellarWalletsKit.setWallet(w.id);
      if (!(await m.isAvailable().catch(() => false))) return "missing";
      const probe = probeOf(w.id);
      if (!probe) return "ok";
      const seen = await look(probe);
      return seen ? (standing(w.address, seen) ?? "missing") : "missing";
    },
    async address() {
      try {
        const probe = probeOf(selectedId());
        if (probe) return await probe.address();
        return (await StellarWalletsKit.getAddress()).address;
      } catch {
        return undefined;
      }
    },
    async network() {
      try {
        const probe = probeOf(selectedId());
        if (probe) return await probe.network();
        return (await StellarWalletsKit.getNetwork()).networkPassphrase;
      } catch {
        return undefined;
      }
    },
    async signTransaction(xdr, address) {
      try {
        return (await StellarWalletsKit.signTransaction(xdr, { networkPassphrase: NETWORK_PASSPHRASE, address })).signedTxXdr;
      } catch (e) {
        fail(e);
      }
    },
    async signMessage(message, address) {
      try {
        return (await StellarWalletsKit.signMessage(message, { networkPassphrase: NETWORK_PASSPHRASE, address })).signedMessage;
      } catch (e) {
        fail(e);
      }
    },
    async requestAccess() {
      try {
        return (await StellarWalletsKit.selectedModule.getAddress()).address;
      } catch (e) {
        fail(e);
      }
    },
    adopt(w) {
      // The Kit keeps and saves its own copy of the address.
      activeAddress.value = w.address;
    },
    async disconnect() {
      await StellarWalletsKit.disconnect().catch(() => undefined);
      try {
        localStorage.removeItem(KIT_ADDRESS);
        localStorage.removeItem(KIT_MODULE);
      } catch {
        /* nothing saved */
      }
    },
    onChange(cb) {
      const stop = watch(() => probeOf(selectedId()), cb);
      let live = true;
      for (const m of modules as ModuleInterface[]) {
        m.onChange?.((e) => {
          if (live && selected() === m && !e.error && e.address) cb({ address: e.address, network: e.networkPassphrase });
        });
      }
      return () => {
        live = false;
        stop();
      };
    },
  };
}

/** Wallets offered, for the docs and tests. */
export const OFFERED = ["Varial", "xBull", "Hana Wallet", "Bitget Wallet", "Cactus Link", "D'CENT Wallet", "Fordefi", "Klever Wallet", "OneKey Wallet", "Scopuly"];
