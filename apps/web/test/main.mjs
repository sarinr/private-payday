// Runs the unit tests through Vite, as the app is built, with the test-only wallet.
import { createServer } from "vite";
const server = await createServer({ mode: "wallet-test", appType: "custom", logLevel: "error", server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true, include: [] } });
let code = 0;
try {
  await server.ssrLoadModule("/test/run.ts");
} catch (e) {
  console.error(e);
  code = 1;
}
await server.close();
process.exit(code);
