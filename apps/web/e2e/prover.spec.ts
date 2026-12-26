import { expect, test } from "./fixtures.ts";
import { appendFileSync } from "node:fs";

test("proving works in the browser and the setup file loads under COEP require-corp", async ({ page, browserName }, info) => {
  test.skip(info.project.name.startsWith("phone"), "measured on desktop engines");
  // Long enough for the page to replace a stuck prover (after 90 s) and finish.
  test.setTimeout(420_000);
  await page.goto("/prover-check");
  await page.getByRole("button", { name: "Run the prover check" }).click();
  const done = page.getByTestId("prover-done");
  await expect(done).toBeVisible({ timeout: 400_000 });
  const register = Number(await done.getAttribute("data-register-ms"));
  const transfer = Number(await done.getAttribute("data-transfer-ms"));
  const threads = await done.getAttribute("data-threads");
  const isolated = await done.getAttribute("data-isolated");
  const line = `${info.project.name} (${browserName}): register ${register} ms, transfer ${transfer} ms, threads ${threads}, isolated ${isolated}`;
  console.log(line);
  appendFileSync("test-results/prover-times.txt", line + "\n");
  expect(isolated).toBe(process.env.EXPECT_ISOLATED === "false" ? "false" : "true");
  if (isolated === "false") expect(threads).toBe("1");
});
