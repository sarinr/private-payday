import { results } from "./harness.ts";
for (const f of ["./errors.test.ts", "./offers.test.ts", "./months.test.ts", "./area.test.ts", "./roles.test.ts", "./wallet-watch.test.ts", "./accounts.test.ts", "./blinds.test.ts", "./plan-recovery.test.ts", "./payday.test.ts", "./answers.test.ts", "./crosschain.test.ts", "./backup.test.ts", "./vault-watch.test.ts", "./demo-data.test.ts", "./access-file.test.ts", "./dashboard.test.ts", "./stellar-toml.test.ts"]) {
  console.log(f.replace("./", "").replace(".test.ts", ""));
  await import(f);
}
console.log(`\n${results.pass} passed`);
