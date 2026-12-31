import { results } from "./harness.ts";
for (const f of ["./fixtures.test.ts", "./terms.test.ts", "./curve.test.ts", "./verify.test.ts", "./wallet.test.ts", "./history.test.ts", "./vault-state.test.ts", "./example.test.ts", "./create-company.test.ts", "./collect.test.ts", "./withdraw.test.ts", "./select.test.ts", "./salary-proof.test.ts", "./negative.test.ts", "./cctp.test.ts", "./wiring.test.ts", "./chain.test.ts", "./answers.test.ts"]) {
  console.log(f.replace("./", "").replace(".test.ts", ""));
  await import(f);
}
console.log(`\n${results.pass} passed, ${results.fail} failed`);
process.exit(results.fail ? 1 : 0);
