// Copies bb.js's browser build, intact, to public/bb. bb.js starts its own
// workers relative to its URL, which a bundler would break (see the SDK's
// README, "Browser usage"). The version is pinned to 0.87.0 by the SDK.
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

// pnpm places the SDK's dependencies next to its real directory.
const sdk = realpathSync(join(process.cwd(), "node_modules/stellar-confidential-token-sdk"));
const bbDir = join(dirname(sdk), "@aztec/bb.js");
if (!existsSync(bbDir)) throw new Error(`bb.js not found next to the SDK (${bbDir})`);
const pkg = JSON.parse(readFileSync(join(bbDir, "package.json"), "utf8"));
if (pkg.version !== "0.87.0") throw new Error(`bb.js ${pkg.version} found; the on-chain verifier needs 0.87.0`);
const src = join(bbDir, "dest/browser");
const out = join(process.cwd(), "public/bb");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(src, out, { recursive: true });
console.log(`copied bb.js ${pkg.version} browser build to public/bb`);
