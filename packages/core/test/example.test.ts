// The README's @payday/core example is this file; run it, and keep the two in sync.
import { readFileSync } from "node:fs";
import { check } from "./harness.ts";

const log = console.log;
console.log = () => {};
const ex = await import("../examples/match-check.ts");
console.log = log;
check("README example: exact payment matches", ex.exact === true);
check("README example: one unit short does not match", ex.short === false);
const readme = readFileSync(new URL("../../../README.md", import.meta.url), "utf8");
const source = readFileSync(new URL("../examples/match-check.ts", import.meta.url), "utf8");
check("README contains the example verbatim", readme.includes(source.trim()));
