// payday <command>
//   verify <vault> <period> [--json] [--saved file] [--deployment file] [--rpc url]
//   proof <file>
//   demo
//   prepare <vault> <period> --keys <file> | check <vault> | pay <vault>
//   send --keys <file> --to <G…> --amount <units> | fund <vault> <period> --from <chain> --evm-key <file> | routes
import { proofCommand, verifyCommand } from "./verify-cmd.ts";

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === "verify") {
    process.exit(await verifyCommand(rest));
  } else if (cmd === "proof") {
    process.exit(await proofCommand(rest));
  } else if (cmd === "demo") {
    const { runDemo } = await import("./demo.ts");
    const r = await runDemo({ leaveForAgent: rest.includes("--leave-for-agent") });
    if (rest.includes("--cost-json")) console.log(JSON.stringify(r.cost, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    process.exit(0);
  } else if (["prepare", "check", "pay", "send", "fund", "routes"].includes(cmd ?? "")) {
    const m = await import("./plan-cmd.ts");
    const fn = { prepare: m.prepareCommand, check: m.checkCommand, pay: m.payCommand, send: m.sendCommand, fund: m.fundCommand, routes: m.routesCommand }[cmd as "prepare"];
    process.exit(await fn(rest));
  } else {
    console.error("usage: payday verify <vault> <period> [--json]\n       payday proof <file>\n       payday demo\n       payday prepare <vault> <period> --keys <file>\n       payday check <vault>\n       payday pay <vault>\n       payday send --keys <file> --to <G…> --amount <units>\n       payday fund <vault> <period> --from <chain> --evm-key <file> [--standard]\n       payday routes");
    process.exit(1);
  }
} catch (e) {
  console.error(`\nError: ${(e as Error)?.message ?? e}`);
  process.exit(1);
}
