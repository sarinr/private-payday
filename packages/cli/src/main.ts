// payday <command>
//   verify <vault> <period> [--json] [--saved file] [--deployment file] [--rpc url]
//   proof <file>
//   demo
import { proofCommand, verifyCommand } from "./verify-cmd.ts";

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === "verify") {
    process.exit(await verifyCommand(rest));
  } else if (cmd === "proof") {
    process.exit(await proofCommand(rest));
  } else if (cmd === "demo") {
    const { runDemo } = await import("./demo.ts");
    const r = await runDemo();
    if (rest.includes("--cost-json")) console.log(JSON.stringify(r.cost, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    process.exit(0);
  } else {
    console.error("usage: payday verify <vault> <period> [--json]\n       payday proof <file>\n       payday demo");
    process.exit(1);
  }
} catch (e) {
  console.error(`\nError: ${(e as Error)?.message ?? e}`);
  process.exit(1);
}
