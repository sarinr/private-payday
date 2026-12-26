// The production build ships only the Stellar Wallets Kit modules we offer
// (wallets that sign transactions and messages on testnet with no outside
// project id or relay), never the test wallet, and nothing loaded from
// another host: no WalletConnect, Ledger, Trezor, HOT, remote scripts or fonts.
import { readdirSync, readFileSync } from "node:fs";
const dist = process.env.DIST ?? "dist";
const dir = new URL(`../${dist}/assets/`, import.meta.url);
const files = readdirSync(dir);
const js = files.filter((f) => f.endsWith(".js")).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);
const css = files.filter((f) => f.endsWith(".css")).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]);
const html = readFileSync(new URL(`../${dist}/index.html`, import.meta.url), "utf8");
const forbidden = {
  "test wallet": /__testWallet|wallet-test|payday\.testwallet/,
  WalletConnect: /@reown\/appkit|walletconnect\.com|relay\.walletconnect|WALLET_CONNECT_ID/,
  Ledger: /hw-app-str|hw-transport-webusb|LEDGER_ID/,
  Trezor: /@trezor\/connect|connect\.trezor\.io|TREZOR_ID/,
  "HOT Wallet": /@hot-wallet|HOTWALLET_ID|herewallet/,
  "MetaMask connect SDK": /connect-stellar|METAMASK_ID/,
  Albedo: /albedo\.link|@albedo-link/,
  LOBSTR: /signer-extension-api|LOBSTR_ID/,
  GHOSTSIG: /ghostsig\.dev|GHOSTSIG_ID/,
};
const offered = { Varial: /varial/i, xBull: /xBull Wallet is not open|xbull/i, Hana: /hanaWallet/, Bitget: /BitgetWallet/, "Cactus Link": /cactuslink_stellar/, "D'CENT": /dcent/i, Fordefi: /fordefi/i, Klever: /kleverWallet/, OneKey: /\$onekey/, Scopuly: /scopuly/i };
const found = [];
for (const [name, re] of Object.entries(forbidden)) for (const [f, src] of js) if (re.test(src)) found.push(`${name} in ${f}`);
// Nothing from another host: no remote script, stylesheet or font.
const remote = /<script[^>]+src=["']https?:|<link[^>]+href=["']https?:|@import\s+url\(["']?https?:|src:\s*url\(["']?https?:/i;
if (remote.test(html)) found.push("a remote script or stylesheet in index.html");
for (const [f, src] of css) if (/url\(["']?https?:/i.test(src)) found.push(`a remote url in ${f}`);
const missing = Object.entries(offered).filter(([, re]) => !js.some(([, src]) => re.test(src))).map(([n]) => n);
if (found.length || missing.length) {
  console.error([found.length ? `not allowed in the build: ${found.join("; ")}` : "", missing.length ? `offered wallets missing from the build: ${missing.join(", ")}` : ""].filter(Boolean).join("\n"));
  process.exit(1);
}
console.log(`bundle check: ${Object.keys(offered).length} offered wallets, no test wallet, no WalletConnect, Ledger, Trezor or HOT, nothing remote (${js.length} scripts)`);
