// Stellar RPC access (stellar-sdk 17). Reads go through simulation from a
// null account, so verification needs no funded account.
import {
  Account,
  Address,
  Contract,
  Keypair,
  SorobanDataBuilder,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export { Address, Keypair, xdr, scValToNative, nativeToScVal };

const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Signs transactions for one Stellar account. */
export interface Signer {
  publicKey: string;
  /** A person approves each signature (a wallet): give transactions more time before they expire. */
  interactive?: boolean;
  /** Signs a base64 transaction envelope and returns the signed envelope. */
  sign(txXdr: string, passphrase: string): Promise<string>;
}

/** A signer backed by a local keypair (CLI and guest wallets). */
export function keypairSigner(kp: Keypair): Signer {
  return {
    publicKey: kp.publicKey(),
    async sign(txXdr, passphrase) {
      const tx = TransactionBuilder.fromXDR(txXdr, passphrase);
      tx.sign(kp);
      return tx.toXDR();
    },
  };
}

/** A transaction that was applied on chain. */
export interface Sent {
  hash: string;
  ledger: number;
  returnValue?: xdr.ScVal;
  feeCharged: string;
  sorobanData?: xdr.SorobanTransactionData;
  envelopeBytes: number;
}

/**
 * A transaction that failed. `contractError` is the contract's error code when
 * it is readable; `status` is the final on-chain status (`FAILED`) when the
 * transaction was included, and undefined when it never reached a ledger or
 * its outcome is unknown. `resultCode` is the network's transaction result,
 * such as `tx_bad_seq` or `tx_bad_auth`, when it gave one.
 */
export class TxFailed extends Error {
  constructor(
    message: string,
    readonly hash?: string,
    readonly contractError?: number,
    readonly status?: string,
    readonly resultCode?: string,
  ) {
    super(message);
  }
}

/** The result code of a TransactionResult (`txBadAuth` → `tx_bad_auth`), from either XDR API. */
export function resultCodeOf(r: unknown): string | undefined {
  const res = (r as { result?: unknown })?.result;
  const raw =
    (res as { type?: unknown })?.type ??
    (typeof res === "function" ? (res as () => { switch(): { name?: string } }).call(r).switch().name : undefined);
  return typeof raw === "string" ? raw.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) : undefined;
}

/** Extracts `Error(Contract, #N)` from a simulation or diagnostic message. */
export function contractErrorCode(text: string): number | undefined {
  // Simulation text: "Error(Contract, #20)". Diagnostic JSON: {"error":{"contract":20}}.
  const m = /Error\(Contract, #(\d+)\)/.exec(text) ?? /"error"\s*:\s*\{\s*"contract"\s*:\s*(\d+)/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** ScVal builders for contract arguments. */
export const sc = {
  addr: (a: string) => new Address(a).toScVal(),
  u32: (n: number) => nativeToScVal(n, { type: "u32" }),
  u64: (n: bigint | number) => nativeToScVal(BigInt(n), { type: "u64" }),
  i128: (n: bigint) => nativeToScVal(n, { type: "i128" }),
  bytes: (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b)),
  str: (s: string) => nativeToScVal(s, { type: "string" }),
  sym: (s: string) => xdr.ScVal.scvSymbol(s),
};

/**
 * Transient RPC failures worth retrying: up to 5 times, with increasing delay.
 * Includes the network errors of Node ("fetch failed"), Chromium ("Failed to
 * fetch"), Firefox ("NetworkError"), Safari ("Load failed"), axios ("Network
 * Error") and timeouts.
 */
export function isTransient(e: unknown): boolean {
  // A transaction result is an answer from the network, never a network failure.
  if (e instanceof TxFailed) return false;
  const status = (e as { response?: { status?: unknown } })?.response?.status ?? (e as { status?: unknown })?.status;
  if (typeof status === "number" && RETRY_STATUS.has(status)) return true;
  const t = `${(e as { name?: string })?.name ?? ""} ${String((e as { message?: string })?.message ?? JSON.stringify(e))}`;
  return /queue full|retry later|ECONNRESET|ETIMEDOUT|ECONNABORTED|EAI_AGAIN|fetch failed|Failed to fetch|NetworkError|Load failed|Network Error|timeout|timed out|TimeoutError|AbortError|socket hang up|TRY_AGAIN_LATER|(?:status code|\bHTTP(?:\/[\d.]+)?) (?:429|502|503|504)\b/i.test(t);
}
const RETRY_STATUS = new Set([429, 502, 503, 504]);

/** Runs `fn`, retrying transient RPC failures up to `attempts` times with increasing delay. */
export async function withRetry<T>(_label: string, fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts || !isTransient(e)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** (i - 1)));
    }
  }
}

export interface SendOpts {
  /** Called after signing, before submission: the transaction hash and the last second it can be included. */
  onSigned?: (hash: string, until: number) => void;
  /** Seconds the transaction stays valid (default 300). A shorter deadline settles an unknown outcome sooner. */
  validSecs?: number;
}

/** A Stellar RPC client: views through simulation, and submission that waits for the result. */
/** When this page last saw the network answer TRY_AGAIN_LATER (ms since the epoch), so callers can allow more time. */
export const networkBusy = { at: 0 };

export class Rpc {
  readonly server: rpc.Server;
  passphrase = "";
  protocol = 0;
  /** How many times, and how far apart (growing to 4x), a transaction answered TRY_AGAIN_LATER is sent again: about 105 s in all. */
  tryAgain = { attempts: 12, delayMs: 2500 };
  /** The newest ledger that one of this client's transactions landed in. */
  private landed = 0;
  /** How often an answer from an older ledger is asked for again. */
  catchUp = { attempts: 15, delayMs: 1000 };
  /** XLM fees charged per signing account, in stroops, for every transaction this client submitted (failed ones too). */
  readonly spent = new Map<string, bigint>();
  /** Fees charged per transaction label, in stroops. */
  readonly spentByLabel = new Map<string, bigint[]>();

  private recordFee(account: string, label: string, fee: unknown) {
    const f = BigInt(String(fee ?? 0));
    this.spent.set(account, (this.spent.get(account) ?? 0n) + f);
    this.spentByLabel.set(label, [...(this.spentByLabel.get(label) ?? []), f]);
  }

  constructor(readonly url: string) {
    this.server = new rpc.Server(url, { allowHttp: url.startsWith("http://") });
  }

  async init(): Promise<this> {
    const n = await this.server.getNetwork();
    this.passphrase = n.passphrase;
    this.protocol = Number(n.protocolVersion);
    return this;
  }

  private build(source: Account, op: xdr.Operation, fee = "10000000", validSecs = 300) {
    return new TransactionBuilder(source, { fee, networkPassphrase: this.passphrase }).addOperation(op).setTimeout(validSecs).build();
  }

  /**
   * RPC is several servers: one that is a ledger behind does not see our last transaction yet, and would
   * refuse the next step (money just minted, a month just opened). Such an answer is asked for again.
   */
  private async simulateCurrent(label: string, tx: Parameters<rpc.Server["simulateTransaction"]>[0]) {
    for (let i = 1; ; i++) {
      const sim = await withRetry(label, () => this.server.simulateTransaction(tx));
      if (Number(sim.latestLedger) >= this.landed || i >= this.catchUp.attempts) return sim;
      await new Promise((r) => setTimeout(r, this.catchUp.delayMs));
    }
  }

  /** Simulates a call. Throws with the simulation error text on failure. */
  async simulate(op: xdr.Operation, source?: string): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const acct = source ? await withRetry("getAccount", () => this.server.getAccount(source)) : new Account(NULL_ACCOUNT, "0");
    const sim = await this.simulateCurrent("simulate", this.build(acct, op));
    if (rpc.Api.isSimulationError(sim)) throw new TxFailed(sim.error, undefined, contractErrorCode(sim.error));
    return sim as rpc.Api.SimulateTransactionSuccessResponse;
  }

  /** A read-only contract call; returns the native value. */
  async view<T = unknown>(contract: string, fn: string, args: xdr.ScVal[] = []): Promise<T> {
    const sim = await this.simulate(new Contract(contract).call(fn, ...args));
    return scValToNative(sim.result!.retval) as T;
  }

  /**
   * Simulate, sign, send and wait. `adjust` may change the simulated
   * resources and footprint before signing; the fee follows its resource fee.
   */
  async send(signer: Signer, op: xdr.Operation, label: string, adjust?: (data: SorobanDataBuilder) => SorobanDataBuilder, opts?: SendOpts): Promise<Sent> {
    // A transaction from the same account landed first (another tab, or a page before a reload):
    // the sequence number is used, nothing was applied, so build again with the next one.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.sendOnce(signer, op, label, adjust, opts);
      } catch (e) {
        if (attempt >= 3 || !(e instanceof TxFailed) || e.resultCode !== "tx_bad_seq") throw e;
      }
    }
  }

  private async sendOnce(signer: Signer, op: xdr.Operation, label: string, adjust?: (data: SorobanDataBuilder) => SorobanDataBuilder, opts?: SendOpts): Promise<Sent> {
    const source = await withRetry(label, () => this.server.getAccount(signer.publicKey));
    const tx = this.build(source, op, undefined, opts?.validSecs);
    const sim = await this.simulateCurrent(label, tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new TxFailed(`${label}: simulation failed: ${sim.error}`, undefined, contractErrorCode(sim.error));
    }
    let assembled;
    try {
      assembled = rpc.assembleTransaction(tx, sim).build();
      if (adjust) {
        const data = adjust(new SorobanDataBuilder((sim as rpc.Api.SimulateTransactionSuccessResponse).transactionData.build())).build();
        assembled = TransactionBuilder.cloneFrom(assembled, { sorobanData: data }).build();
      }
    } catch (e) {
      const fee = (sim as rpc.Api.SimulateTransactionSuccessResponse).minResourceFee;
      throw new TxFailed(`${label}: cannot build the transaction (resource fee ${fee} stroops): ${(e as Error).message}`);
    }
    return this.submit(signer, assembled.toXDR(), label, false, opts);
  }

  /** Classic (non-Soroban) operation: build, sign, send, wait. No simulation. */
  async sendClassic(signer: Signer, op: xdr.Operation, label: string): Promise<Sent> {
    const source = await withRetry(label, () => this.server.getAccount(signer.publicKey));
    const tx = new TransactionBuilder(source, { fee: "1000", networkPassphrase: this.passphrase }).addOperation(op).setTimeout(300).build();
    return this.submit(signer, tx.toXDR(), label);
  }

  /** The account's native balance in stroops, or null if the account does not exist. */
  async xlmBalance(address: string): Promise<bigint | null> {
    const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrPublicKey() }));
    const r = await withRetry("getLedgerEntries", () => this.server.getLedgerEntries(key));
    const e = r.entries[0];
    if (!e) return null;
    const v = e.val as unknown as { account?: { balance: unknown } };
    return BigInt(String(v.account?.balance ?? 0));
  }

  /**
   * Waits until this RPC node sees `address`. Friendbot answers once the
   * account exists on the network, which can be before the RPC node has
   * ingested that ledger.
   */
  async waitForAccount(address: string, timeoutMs = 30_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    while ((await this.xlmBalance(address)) === null) {
      if (Date.now() > end) throw new Error(`account ${address} is not visible on Stellar RPC after ${timeoutMs / 1000} s`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  /**
   * Builds a transaction with resources and footprint given by the caller
   * (no simulation), so a call that simulation would reject can still be
   * submitted and fail on chain.
   */
  async sendPrepared(signer: Signer, op: xdr.Operation, data: xdr.SorobanTransactionData, label: string): Promise<Sent> {
    const source = await withRetry(label, () => this.server.getAccount(signer.publicKey));
    const fee = (BigInt(data.resourceFee.toString()) + 100_000n).toString();
    const tx = new TransactionBuilder(source, { fee, networkPassphrase: this.passphrase, sorobanData: data })
      .addOperation(op)
      .setTimeout(300)
      .build();
    return this.submit(signer, tx.toXDR(), label, true);
  }

  private async submit(signer: Signer, txXdr: string, label: string, expectFailure = false, opts?: SendOpts): Promise<Sent> {
    const signed = TransactionBuilder.fromXDR(await signer.sign(txXdr, this.passphrase), this.passphrase);
    const hash = Buffer.from(signed.hash()).toString("hex");
    const until = Number((signed as { timeBounds?: { maxTime: string } }).timeBounds?.maxTime ?? 0);
    opts?.onSigned?.(hash, until);
    try {
      return await this.submitSigned(signed, signer, label, expectFailure);
    } catch (e) {
      // Signed, but the result is unknown: callers check the hash before anything is sent again.
      const unknown = !(e instanceof TxFailed) || e.status === "NOT_FOUND";
      if (unknown && e && typeof e === "object") Object.assign(e, { unsettledTx: { hash, until } });
      throw e;
    }
  }

  private async submitSigned(signed: ReturnType<typeof TransactionBuilder.fromXDR>, signer: Signer, label: string, expectFailure: boolean): Promise<Sent> {
    const envelopeBytes = Buffer.from(signed.toXDR(), "base64").length;
    let sent = await withRetry(label, () => this.server.sendTransaction(signed));
    // TRY_AGAIN_LATER: the network's queue was full and it did not take the transaction. Sending the same
    // signed transaction again is safe: it has one hash and one sequence number, so it applies at most once.
    if (sent.status === "TRY_AGAIN_LATER") networkBusy.at = Date.now();
    for (let i = 1; sent.status === "TRY_AGAIN_LATER" && i <= this.tryAgain.attempts; i++) {
      await new Promise((r) => setTimeout(r, this.tryAgain.delayMs * Math.min(i, 4)));
      sent = await withRetry(label, () => this.server.sendTransaction(signed));
    }
    if (sent.status === "TRY_AGAIN_LATER") throw new Error(`${label}: the network is busy and did not take the transaction (TRY_AGAIN_LATER)`);
    if (sent.status === "ERROR") {
      const code = resultCodeOf(sent.errorResult);
      throw new TxFailed(`${label}: rejected before inclusion: ${code ?? JSON.stringify(sent.errorResult)}`, undefined, undefined, undefined, code);
    }
    const got = await withRetry(label, () => this.server.pollTransaction(sent.hash, { attempts: 90, sleepStrategy: () => 2000 }));
    this.recordFee(signer.publicKey, label, (got as { resultXdr?: { feeCharged?: unknown } }).resultXdr?.feeCharged);
    if (got.status !== "SUCCESS") {
      const diag = expectFailure ? await this.diagnostics(sent.hash) : "";
      throw new TxFailed(`${label}: ${got.status}`, sent.hash, contractErrorCode(diag), got.status, resultCodeOf((got as { resultXdr?: unknown }).resultXdr));
    }
    const ok = got as rpc.Api.GetSuccessfulTransactionResponse;
    this.landed = Math.max(this.landed, ok.ledger);
    const env = signed.toEnvelope() as unknown as { v1?: { tx?: { ext?: { sorobanData?: xdr.SorobanTransactionData } } } };
    return {
      hash: sent.hash,
      ledger: ok.ledger,
      returnValue: ok.returnValue,
      feeCharged: String(ok.resultXdr.feeCharged),
      sorobanData: env.v1?.tx?.ext?.sorobanData,
      envelopeBytes,
    };
  }

  /**
   * Whether a transaction was included, and since when RPC keeps transactions:
   * NOT_FOUND for one whose deadline is older than `oldestTime` proves nothing.
   */
  async txInfo(hash: string): Promise<{ status: "SUCCESS" | "FAILED" | "NOT_FOUND"; oldestTime: number; latestTime: number }> {
    const r = (await withRetry("getTransaction", () => this.server.getTransaction(hash))) as { status: string; oldestLedgerCloseTime?: number | string; latestLedgerCloseTime?: number | string };
    return { status: r.status === "SUCCESS" ? "SUCCESS" : r.status === "FAILED" ? "FAILED" : "NOT_FOUND", oldestTime: Number(r.oldestLedgerCloseTime ?? 0), latestTime: Number(r.latestLedgerCloseTime ?? 0) };
  }

  /** How a signed transaction is waited for; tests make it short. */
  settling = { everyMs: 4000, graceSecs: 60 };

  /**
   * Waits until the chain decides a signed transaction. NOT_SENT only when a ledger closed after its deadline
   * and RPC still keeps that time; TOO_OLD when RPC no longer does. Throws when RPC does not say within
   * `graceSecs` of the deadline: then nothing is known.
   */
  async outcome(hash: string, until: number, onWait?: () => void): Promise<"SUCCESS" | "FAILED" | "NOT_SENT" | "TOO_OLD"> {
    for (;;) {
      let last: unknown = new Error("Stellar RPC has not reached the transaction's deadline yet");
      try {
        const i = await this.txInfo(hash);
        if (i.status !== "NOT_FOUND") return i.status;
        if (until > 0 && i.latestTime > until) return i.oldestTime <= until ? "NOT_SENT" : "TOO_OLD";
      } catch (e) {
        last = e;
      }
      if (Date.now() / 1000 > until + this.settling.graceSecs) throw last;
      onWait?.();
      await new Promise((r) => setTimeout(r, this.settling.everyMs));
    }
  }

  /** The transaction's diagnostic events, as JSON text (for error codes). */
  async diagnostics(hash: string): Promise<string> {
    const r = await this.rawGetTransaction(hash);
    return JSON.stringify(r?.diagnosticEventsJson ?? []);
  }

  async rawGetTransaction(hash: string): Promise<Record<string, any> | undefined> {
    const r = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash, xdrFormat: "json" } }),
    }).then((x) => x.json());
    return r.result;
  }

  /** Actual resource use from the applied transaction's core_metrics events. */
  async coreMetrics(hash: string): Promise<{ metrics: Record<string, number>; calls: string[] }> {
    const r = await this.rawGetTransaction(hash);
    const metrics: Record<string, number> = {};
    const calls: string[] = [];
    for (const ev of r?.diagnosticEventsJson ?? []) {
      const b = ev.event.body.v0;
      const t0 = b.topics?.[0]?.symbol;
      if (t0 === "core_metrics") metrics[b.topics[1].symbol] = Number(b.data.u64);
      if (t0 === "fn_call") calls.push(b.topics[2]?.symbol);
    }
    return { metrics, calls };
  }

  /** The wasm hash a contract instance runs, or null for a non-wasm contract. */
  async contractWasmHash(contract: string): Promise<string | null> {
    const inst = await this.contractInstance(contract);
    const exe = inst.executable as { type: string; wasmHash?: { value?: Uint8Array } | Uint8Array };
    if (exe.type !== "contractExecutableWasm" || !exe.wasmHash) return null;
    const h = exe.wasmHash instanceof Uint8Array ? exe.wasmHash : exe.wasmHash.value!;
    return Buffer.from(h).toString("hex");
  }

  /** Instance storage of a contract, as native key → value. */
  async instanceStorage(contract: string): Promise<Map<string, unknown>> {
    const inst = await this.contractInstance(contract);
    const out = new Map<string, unknown>();
    for (const e of (inst.storage ?? []) as { key: xdr.ScVal; val: xdr.ScVal }[]) {
      out.set(JSON.stringify(scValToNative(e.key)), scValToNative(e.val));
    }
    return out;
  }

  private async contractInstance(contract: string): Promise<{ executable: unknown; storage?: unknown[] }> {
    const key = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(contract).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    );
    const r = await withRetry("getLedgerEntries", () => this.server.getLedgerEntries(key));
    const entry = r.entries[0];
    if (!entry) throw new Error(`contract ${contract} not found (or archived)`);
    const v = entry.val as unknown as { contractData: { val: { instance: { executable: unknown; storage?: unknown[] } } } };
    return v.contractData.val.instance;
  }

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }
}
