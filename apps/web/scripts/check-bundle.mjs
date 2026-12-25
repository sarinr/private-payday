// The production build must contain only the wallet module we ship (Varial)
// and never the test wallet: no code from the kit's other modules.
import { readdirSync, readFileSync } from "node:fs";
const dir = new URL("../dist/assets/", import.meta.url);
const js = readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);
const forbidden = {
  "test wallet": /__testWallet|wallet-test/,
  "xBull": /xbull-wallet-connect|XBULL_ID|xBullWalletConnect/,
  "Albedo": /albedo\.link|@albedo-link/,
  "LOBSTR": /signer-extension-api|LOBSTR_ID/,
  "Rabet": /RABET_ID|window\.rabet/,
  "Hana": /HANA_ID|hanaWallet/,
  "HOT Wallet": /@hot-wallet|HOTWALLET_ID/,
  "Ledger": /hw-app-str|hw-transport-webusb|LEDGER_ID/,
  "Trezor": /@trezor\/connect|TREZOR_ID/,
  "WalletConnect": /@reown\/appkit|walletconnect\.com|WALLET_CONNECT_ID/,
  "MetaMask Stellar snap": /connect-stellar|METAMASK_ID/,
  "Klever": /KLEVER_ID|klever/i,
};
const found = [];
for (const [name, re] of Object.entries(forbidden)) for (const [f, src] of js) if (re.test(src)) found.push(`${name} in ${f}`);
const varial = js.some(([, src]) => /varial/i.test(src));
if (found.length || !varial) {
  console.error(found.length ? `unused wallet code in the build: ${found.join("; ")}` : "the Varial module is missing from the build");
  process.exit(1);
}
console.log(`bundle check: Varial only, no test wallet, no other wallet modules (${js.length} scripts)`);
