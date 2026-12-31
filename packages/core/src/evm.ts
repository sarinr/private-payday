// The EVM library the funding flow uses, re-exported so scripts and the CLI
// use the same pinned version as the web app.
export * from "viem";
export { privateKeyToAccount, generatePrivateKey } from "viem/accounts";

import { BaseError, UserRejectedRequestError, decodeEventLog, hexToBytes, parseAbi, type Hex } from "viem";
import { CCTP, contractBytes32, parseForwarderHook } from "./cctp.ts";

const BURN_EVENT = parseAbi([
  "event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)",
]);

export interface OurBurn {
  usdc: string;
  account: string;
  vault: string;
  /** Unknown for a transfer started with v0.3.0. */
  amount?: bigint;
}

/** True only for a burn of this account's USDC, through Circle's forwarder on Stellar, to this vault. */
export function isOurBurn(log: { address: string; topics: readonly string[]; data: string }, want: OurBurn): boolean {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (!same(log.address, CCTP.tokenMessenger)) return false;
  try {
    const { args: a } = decodeEventLog({ abi: BURN_EVENT, topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex });
    const forwarder = contractBytes32(CCTP.forwarder);
    return (
      same(a.burnToken, want.usdc) && same(a.depositor, want.account) && same(a.mintRecipient, forwarder) && same(a.destinationCaller, forwarder) &&
      a.destinationDomain === CCTP.stellarDomain && (want.amount === undefined || a.amount === want.amount) && parseForwarderHook(hexToBytes(a.hookData)) === want.vault
    );
  } catch {
    return false;
  }
}

/** The person said no in their EVM wallet: nothing was sent. An unknown error is never taken for that. */
export function isRejection(e: unknown): boolean {
  const said = (x: unknown) => x instanceof UserRejectedRequestError || (x as { code?: unknown })?.code === 4001;
  return said(e) || (e instanceof BaseError && !!e.walk(said));
}
