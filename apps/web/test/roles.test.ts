// Finding a wallet's companies from public data, what is saved per address, and read errors.
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { t } from "./harness.ts";
import { keysWith, remove } from "../src/lib/store.ts";
import { dashboardOf, findRoles, parseInvite, rememberCompany, rememberInvite, rememberLast, savedRoles, type RoleReader } from "../src/lib/roles.ts";

const A = Keypair.random().publicKey();
const B = Keypair.random().publicKey();
const fail = async () => { throw new Error("503"); };
const reader = (o: Partial<RoleReader> = {}): RoleReader => ({ createdBy: async () => [], worksFor: async () => [], factoryOf: async (v) => (v.startsWith("OUR") ? "F" : null), employerOf: async () => "someone", joined: async () => false, ...o });
const fresh = () => keysWith("local", "").forEach((k) => remove("local", k));

await t("an employer and a worker are found from recent events", async () => {
  fresh();
  const r = await findRoles(reader({ createdBy: async () => ["OUR1"], worksFor: async () => ["OUR2"], employerOf: async (v) => (v === "OUR1" ? A : "someone") }), A);
  assert.deepEqual(r.roles.employer, [{ vault: "OUR1", factory: "F" }]);
  assert.deepEqual(r.roles.employee, [{ vault: "OUR2", factory: "F" }]);
  assert.ok(r.complete);
  assert.deepEqual(savedRoles(A), r.roles);
});
await t("a vault our factories did not create is ignored", async () => {
  fresh();
  const r = await findRoles(reader({ createdBy: async () => ["FAKE"], worksFor: async () => ["FAKE"], employerOf: async () => A, joined: async () => true }), A);
  assert.deepEqual([r.roles.employer, r.roles.employee, r.complete], [[], [], true]);
});
await t("an event that names someone else's company as mine gives no employer role", async () => {
  fresh();
  assert.deepEqual((await findRoles(reader({ createdBy: async () => ["OUR1"], employerOf: async () => B }), A)).roles.employer, []);
});
await t("an opened invite counts only for the account that joined", async () => {
  fresh();
  rememberInvite({ vault: "OUR3", invite: "ab" });
  const joined: RoleReader["joined"] = async (v, address, invites) => v === "OUR3" && address === A && invites.includes("ab");
  assert.equal((await findRoles(reader({ joined }), A)).roles.employee.length, 1);
  assert.equal((await findRoles(reader({ joined }), B)).roles.employee.length, 0);
});
await t("companies this browser knew before roles were saved are found", async () => {
  fresh();
  localStorage.setItem("payday.team.OUR4", "[]");
  localStorage.setItem("payday.activity.v1.OUR5", JSON.stringify([{ account: A }]));
  const r = await findRoles(reader({ employerOf: async (v) => (v === "OUR4" ? A : "x"), joined: async (v) => v === "OUR5" }), A);
  assert.deepEqual([r.roles.employer[0]?.vault, r.roles.employee[0]?.vault], ["OUR4", "OUR5"]);
});
await t("a read error never means there is no company", async () => {
  fresh();
  assert.equal((await findRoles(reader({ createdBy: fail }), A)).complete, false);
  assert.equal((await findRoles(reader({ worksFor: async () => ["OUR1"], factoryOf: fail }), A)).complete, false);
  rememberCompany(A, "employer", { vault: "OUR1", factory: "F" });
  const r = await findRoles(reader({ createdBy: fail, worksFor: fail }), A);
  assert.equal(r.roles.employer.length, 1);
});
await t("nothing saved for one account shows for another", () => {
  fresh();
  rememberCompany(A, "employer", { vault: "OUR1", factory: "F" });
  assert.deepEqual(savedRoles(B), { employer: [], employee: [] });
});
await t("only public fields are saved", () => {
  fresh();
  rememberCompany(A, "employer", { vault: "OUR1", factory: "F", name: "Ann", salary: "100", key: "S" } as never);
  rememberLast(A, "employer");
  const raw = [...Array(localStorage.length).keys()].map((i) => localStorage.getItem(localStorage.key(i)!)).join();
  assert.equal(raw, JSON.stringify({ employer: [{ vault: "OUR1", factory: "F" }], employee: [], last: "employer" }));
});
await t("the dashboard: the only role, or the one used last", () => {
  const c = [{ vault: "V", factory: "F" }];
  assert.equal(dashboardOf({ employer: [], employee: [] }), null);
  assert.equal(dashboardOf({ employer: c, employee: [], last: "employee" }), "/employer");
  assert.equal(dashboardOf({ employer: [], employee: c }), "/employee");
  assert.equal(dashboardOf({ employer: c, employee: c, last: "employee" }), "/employee");
  assert.equal(dashboardOf({ employer: c, employee: c, last: "employer" }), "/employer");
});
await t("an invite link is read from its fragment; an incomplete one is refused", () => {
  const v = "CDPUDYKYERHZZEC52UNCWKIPWTB34DK47PZ7N3WADJHQ6OQ52X7L7WTS";
  const i = "ab".repeat(32);
  assert.deepEqual(parseInvite(` https://private-payday.pages.dev/join#v=${v}&i=${i} `), { vault: v, invite: i });
  for (const bad of ["", "https://x/join", `https://x/join#v=${v}`, `#v=${v}&i=zz`]) assert.equal(parseInvite(bad), null);
});
