// Stellar Wallets Kit 2.8.0 (Creit Tech, MIT), with only the wallets we
// tested with both signTransaction and signMessage: Varial (formerly
// Freighter). WalletConnect is left out: it needs an outside project id and relay.
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { KitEventType, Networks } from "@creit.tech/stellar-wallets-kit/types";
import { VarialModule, VARIAL_ID } from "@creit.tech/stellar-wallets-kit/modules/varial";
import { NETWORK_PASSPHRASE, WalletError, type WalletAdapter, type WalletOption } from "./wallet.ts";

const OPTIONS: WalletOption[] = [{ id: VARIAL_ID, name: "Varial (formerly Freighter)", signsMessages: true, installUrl: "https://varialwallet.com/" }];

function fail(e: unknown): never {
  const m = String((e as { message?: string })?.message ?? e);
  if (/reject|denied|declin|cancel/i.test(m)) throw new WalletError("You declined in your wallet. Nothing was sent.", "rejected");
  if (/not (installed|available|connected)|no wallet/i.test(m)) throw new WalletError("The wallet is not available in this browser.", "unavailable");
  throw new WalletError(`The wallet reported: ${m.slice(0, 160)}`, "other");
}

export function kitAdapter(): WalletAdapter {
  const varial = new VarialModule();
  StellarWalletsKit.init({ modules: [varial], network: Networks.TESTNET, selectedWalletId: VARIAL_ID });
  return {
    async options() {
      return Promise.all(OPTIONS.map(async (o) => ({ ...o, available: await varial.isAvailable().catch(() => false) })));
    },
    async connect(id) {
      StellarWalletsKit.setWallet(id);
      try {
        return (await StellarWalletsKit.fetchAddress()).address;
      } catch (e) {
        fail(e);
      }
    },
    async address() {
      try {
        return (await StellarWalletsKit.getAddress()).address;
      } catch {
        return undefined;
      }
    },
    async network() {
      try {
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
    async disconnect() {
      await StellarWalletsKit.disconnect();
    },
    onChange(cb) {
      return StellarWalletsKit.on(KitEventType.STATE_UPDATED, (ev) => cb({ address: ev.payload?.address ?? undefined, network: ev.payload?.networkPassphrase }));
    },
  };
}
