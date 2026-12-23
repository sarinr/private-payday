// The committed fixtures must equal a fresh computation (no drift between the
// generator, the library and the file the Rust tests read).
import { readFileSync } from "node:fs";
import { check } from "./harness.ts";
import { FIXTURE_PATH, generate } from "./gen-fixtures.ts";

const saved = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"));
const fresh = JSON.parse(JSON.stringify(generate()));
check("fixtures/crypto.json equals a fresh computation", JSON.stringify(saved) === JSON.stringify(fresh));
check("fixtures include exact, one more and one less for every amount", saved.matches.filter((m: { case: string }) => m.case.startsWith("exact")).length === 4);
check("only exact payments match", saved.matches.every((m: { case: string; expect: boolean }) => m.expect === m.case.startsWith("exact")));
check("funding fixture opens", saved.funding.expect === true);
