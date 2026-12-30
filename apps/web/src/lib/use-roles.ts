// The connected wallet's roles for the screens: saved ones at once, then a search of public data.
import { useEffect, useSyncExternalStore } from "react";
import { FactoryClient, VaultClient, fetchFilteredEvents, sc, scValToNative, xdr, type Company as ChainCompany } from "@payday/core";
import { NEW, NEW_CIRCLE } from "../config.ts";
import { agreementsOf } from "./engine.ts";
import { findRoles, rememberCompany, rememberLast, savedRoles, type Company, type Role, type RoleReader, type Roles } from "./roles.ts";
import { getRpc } from "./rpc.ts";
import { onDisconnect } from "./wallet.ts";

export interface RolesState {
  address: string;
  /** "failed": testnet did not answer, so an empty list does not mean there is no company. */
  status: "looking" | "ready" | "failed";
  roles: Roles;
}

const FACTORIES = [NEW.contracts.factory, NEW_CIRCLE.contracts.factory];
const sym = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
/** The newest vaults only: anyone can emit events that name an address. */
const MOST = 40;

const infos = new Map<string, Promise<ChainCompany>>();
/** A company's public details, read once per page load. */
export function companyInfo(vault: string): Promise<ChainCompany> {
  let p = infos.get(vault);
  if (!p) {
    p = getRpc().then((rpc) => new VaultClient(rpc, vault).company());
    infos.set(vault, p);
    p.catch(() => infos.delete(vault));
  }
  return p;
}

/** The current factory that created the vault, or null. Throws on a read error. */
export async function factoryOf(vault: string): Promise<string | null> {
  const rpc = await getRpc();
  const is = await Promise.all(FACTORIES.map((f) => new FactoryClient(rpc, f).isCompany(vault)));
  return FACTORIES[is.indexOf(true)] ?? null;
}

const chainReader: RoleReader = {
  async createdBy(address) {
    const a = sc.addr(address).toXDR("base64");
    const evs = await fetchFilteredEvents(await getRpc(), [{ type: "contract", contractIds: FACTORIES, topics: [[sym("company_created"), "*", a]] }]);
    return [...new Set(evs.map((e) => String(scValToNative(xdr.ScVal.fromXDR(e.topics[1]!, "base64")))))].slice(-MOST);
  },
  async worksFor(address) {
    const a = sc.addr(address).toXDR("base64");
    const evs = await fetchFilteredEvents(await getRpc(), [{ type: "contract", topics: [[sym("agreement_offered"), "*", a], [sym("join_requested"), "*", a]] }]);
    return [...new Set(evs.map((e) => e.contractId))].slice(-MOST);
  },
  factoryOf,
  employerOf: async (vault) => (await companyInfo(vault)).employer,
  async joined(vault, address, invites) {
    const rpc = await getRpc();
    const vc = new VaultClient(rpc, vault);
    for (const i of invites) if ((await vc.joins(unhex(i))).includes(address)) return true;
    return (await agreementsOf(rpc, vault, address)).length > 0;
  },
};

let cur: RolesState | null = null;
let looking: string | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
const any = (r: Roles) => r.employer.length + r.employee.length > 0;

function at(address: string): RolesState {
  if (cur?.address !== address) {
    const roles = savedRoles(address);
    cur = { address, roles, status: any(roles) ? "ready" : "looking" };
  }
  return cur;
}

/** Looks again (also "Try again"). Saved companies stay on the screen meanwhile. */
export function lookForRoles(address: string): void {
  if (looking === address) return;
  looking = address;
  if (!any(at(address).roles)) cur = { ...at(address), status: "looking" };
  emit();
  void findRoles(chainReader, address).then(({ roles, complete }) => {
    looking = null;
    if (cur?.address !== address) return;
    cur = { address, roles, status: complete || any(roles) ? "ready" : "failed" };
    emit();
  });
}

const looked = new Set<string>();
/** The roles of `address`. With `look`, public data is searched once per page load. */
export function useRoles(address: string | undefined, look = false): RolesState | null {
  const s = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => (address ? at(address) : null),
  );
  useEffect(() => {
    if (!look || !address || looked.has(address)) return;
    looked.add(address);
    lookForRoles(address);
  }, [look, address]);
  return s;
}

export function noteCompany(address: string, role: "employer" | "employee", c: Company) {
  rememberCompany(address, role, c);
  if (cur?.address === address) cur = { ...cur, roles: savedRoles(address), status: "ready" };
  emit();
}
export function noteLast(address: string, role: Role) {
  if (savedRoles(address).last === role) return;
  rememberLast(address, role);
  if (cur?.address === address) cur = { ...cur, roles: savedRoles(address) };
  emit();
}

onDisconnect(() => {
  cur = null;
  infos.clear();
});
