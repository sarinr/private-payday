// The salary proof page with files that are not paid proofs: nothing is uploaded, bad files get a clear
// message. A real proof is checked in e2e/full.
import { expect, test } from "../fixtures.ts";

const VALID_SHAPE = {
  kind: "payday-salary-proof",
  version: 1,
  network: "Test SDF Network ; September 2015",
  factory: "CAD5KLANZ33BRT3W4IE2RJ7YR7MRHCF4TMCUH3HCUMPQTM5JCKBJNBDQ",
  vault: "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS",
  period: 202612,
  agreement_id: 1,
  worker: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  v: "32174000000",
  r_a: "00000000000000000000000000000000000000000000000000000000000000ff",
};
const file = (body: string, name = "proof.json") => ({ name, mimeType: "application/json", buffer: Buffer.from(body) });

test("broken and oversized files get a clear message; the file is never sent anywhere", async ({ page }) => {
  const bodies: string[] = [];
  page.on("request", (r) => bodies.push(`${r.url()} ${r.postData() ?? ""}`));
  await page.goto("/proof");
  await expect(page.getByRole("heading", { name: "Check a salary proof" })).toBeVisible();
  await page.getByTestId("proof-file").setInputFiles(file("{not json"));
  await expect(page.getByTestId("proof-result")).toHaveAttribute("data-result", "INVALID_FILE");
  await expect(page.getByTestId("proof-result")).toContainText("not a valid salary proof");
  await page.getByTestId("proof-file").setInputFiles(file(JSON.stringify({ ...VALID_SHAPE, kind: "payday-wallet-backup" })));
  await expect(page.getByTestId("proof-result")).toContainText("not a valid salary proof");
  await page.getByTestId("proof-file").setInputFiles(file("x".repeat(5000)));
  await expect(page.getByTestId("proof-result")).toHaveAttribute("data-result", "TOO_BIG");
  await expect(page.getByTestId("proof-result")).toContainText("too large");
  // A well-formed proof whose opening is wrong does not match (read from chain).
  await page.getByTestId("proof-file").setInputFiles(file(JSON.stringify(VALID_SHAPE)));
  await expect(page.getByTestId("proof-result")).toHaveAttribute("data-result", /MISMATCH|NOT_PAID/, { timeout: 90_000 });
  expect(bodies.some((b) => b.includes("32174000000") || b.includes(VALID_SHAPE.r_a))).toBe(false);
});
