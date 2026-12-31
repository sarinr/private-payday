// The token's real transfer circuit pays only 0 to 2^127: no payment can match a negative salary.
import { CircuitProver, H, buildTransferWitness, deriveKeys, randomScalar, scalarMul, setUltraHonkBackendLoader } from "stellar-confidential-token-sdk";
import { loadCircuit } from "stellar-confidential-token-sdk/proving/artifacts";
import { check } from "./harness.ts";
import { MAX_AMOUNT, Q, R_MOD, checkFunding, commit } from "../src/curve.ts";

// Only the circuit's constraints are run here: no proof is made, so no setup file is downloaded.
setUltraHonkBackendLoader(async () => class { generateProof = async () => ({ proof: new Uint8Array(), publicInputs: [] }); } as never);
const circuit = new CircuitProver(loadCircuit("transfer"));
let why = "";
const accepts = (inputs: Record<string, string>) => circuit.prove(inputs).then(() => true, (e) => ((why = String((e as Error).message)), false));

const keys = deriveKeys(randomScalar(), 0x77n);
const pvkB = deriveKeys(randomScalar(), 0x77n).PVK;
const kAud = scalarMul(randomScalar(), H);
const base = { keys, r: 5n, pvkB, kAudR: kAud, kAudS: kAud };

const [rA, rB] = [randomScalar(), randomScalar()];
check("a total of 1 opens the sum of salaries 100 and -99", checkFunding(commit(100n, rA).add(commit(Q - 99n, rB)), 1n, (rA + rB) % Q));

check("the circuit accepts 99 from a balance of 100", await accepts(buildTransferWitness({ ...base, v: 100n, amount: 99n }).inputs));
check("the circuit accepts the largest amount", await accepts(buildTransferWitness({ ...base, v: MAX_AMOUNT, amount: MAX_AMOUNT }).inputs));
check("the circuit refuses the next one", !(await accepts(buildTransferWitness({ ...base, v: MAX_AMOUNT + 1n, amount: MAX_AMOUNT + 1n }).inputs)));

// Every input is consistent with paying -99 (in the circuit's field) from a balance of 100, which leaves 199.
const v = 100n;
const wrapped = buildTransferWitness({ ...base, v: R_MOD + v, amount: R_MOD - 99n }).inputs;
const real = buildTransferWitness({ ...base, v, amount: 0n }).inputs;
const minus = { ...wrapped, v: real.v!, c_spend_x: real.c_spend_x!, c_spend_y: real.c_spend_y! };
check("the circuit refuses -99, for its range and nothing else", !(await accepts(minus)) && /assert_max_bit_size/.test(why), why);
