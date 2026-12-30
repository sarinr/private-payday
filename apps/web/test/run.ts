import { results } from "./harness.ts";
for (const f of ["./errors.test.ts", "./offers.test.ts", "./months.test.ts", "./stellar-toml.test.ts"]) {
  console.log(f.replace("./", "").replace(".test.ts", ""));
  await import(f);
}
console.log(`\n${results.pass} passed`);
process.exit(0);
