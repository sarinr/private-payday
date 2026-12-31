// Which companies a wallet runs or works for, found and saved as public data only.
import { keysWith, readJson, write } from "./store.ts";

export type Role = "employer" | "employee" | "auditor";
export interface Company {
  vault: string;
  factory: string;
}
export interface Roles {
  employer: Company[];
  employee: Company[];
  last?: Role;
}

const NETWORK = "testnet";
const slot = (address: string) => `payday.roles.v1.${NETWORK}.${address}`;
const INVITES = `payday.invites.v1.${NETWORK}`;
const none = (): Roles => ({ employer: [], employee: [] });

export const savedRoles = (address: string): Roles => ({ ...none(), ...readJson<Roles>("local", slot(address)) });

function save(address: string, r: Roles) {
  // Only these fields: never a name, an amount or a key.
  const pick = (c: Company[]) => c.map(({ vault, factory }) => ({ vault, factory }));
  write("local", slot(address), JSON.stringify({ employer: pick(r.employer), employee: pick(r.employee), ...(r.last ? { last: r.last } : {}) }));
}
const add = (list: Company[], c: Company) => (list.some((x) => x.vault === c.vault) ? list : [...list, c]);

export function rememberCompany(address: string, role: "employer" | "employee", c: Company) {
  const r = savedRoles(address);
  save(address, { ...r, [role]: add(r[role], c) });
}
export function rememberLast(address: string, last: Role) {
  const r = savedRoles(address);
  if (r.last !== last) save(address, { ...r, last });
}

export interface Invite {
  vault: string;
  invite: string;
}
/** Invite links opened in this browser. They say nothing about who joined: the chain does. */
export const openedInvites = () => readJson<Invite[]>("local", INVITES) ?? [];
export function rememberInvite(i: Invite) {
  const all = openedInvites();
  if (!all.some((x) => x.vault === i.vault && x.invite === i.invite)) write("local", INVITES, JSON.stringify([...all, i].slice(-50)));
}

export function parseInvite(link: string): Invite | null {
  const at = link.indexOf("#");
  const q = new URLSearchParams(at < 0 ? "" : link.slice(at + 1).trim());
  const vault = q.get("v") ?? "";
  const invite = q.get("i") ?? "";
  return /^C[A-Z2-7]{55}$/.test(vault) && /^[0-9a-f]{64}$/.test(invite) ? { vault, invite } : null;
}

/** Each throws on a read error. */
export interface RoleReader {
  /** From company_created events. */
  createdBy(address: string): Promise<string[]>;
  /** From recent offers and join requests. */
  worksFor(address: string): Promise<string[]>;
  /** Null when none of our factories created the vault. */
  factoryOf(vault: string): Promise<string | null>;
  employerOf(vault: string): Promise<string>;
  joined(vault: string, address: string, invites: string[]): Promise<boolean>;
}

/** Vaults this browser kept names or transactions for, before roles were saved. */
function earlierVaults(address: string): string[] {
  const team = keysWith("local", "payday.team.").map((k) => k.slice("payday.team.".length));
  const act = keysWith("local", "payday.activity.v1.")
    .filter((k) => (readJson<{ account: string }[]>("local", k) ?? []).some((r) => r.account === address))
    .map((k) => k.slice("payday.activity.v1.".length));
  return [...team, ...act];
}

/** `complete` is false when something could not be read: then an empty result means "unknown", never "none". */
export async function findRoles(reader: RoleReader, address: string): Promise<{ roles: Roles; complete: boolean }> {
  let complete = true;
  const tried = async <T>(p: Promise<T>, otherwise: T): Promise<T> => {
    try {
      return await p;
    } catch {
      complete = false;
      return otherwise;
    }
  };
  const before = savedRoles(address);
  const invites = openedInvites();
  const [created, works] = await Promise.all([tried(reader.createdBy(address), []), tried(reader.worksFor(address), [])]);
  const known = new Set([...before.employer, ...before.employee].map((c) => c.vault));
  const candidates = [...new Set([...created, ...works, ...earlierVaults(address), ...invites.map((i) => i.vault)])];
  const found = await Promise.all(
    candidates.map((vault) =>
      tried(
        (async () => {
          if (known.has(vault) && !created.includes(vault) && !works.includes(vault)) return null;
          const factory = await reader.factoryOf(vault);
          if (!factory) return null;
          const [employer, joined] = await Promise.all([reader.employerOf(vault), reader.joined(vault, address, invites.filter((i) => i.vault === vault).map((i) => i.invite))]);
          return { c: { vault, factory }, employer: employer === address, employee: joined || works.includes(vault) };
        })(),
        null,
      ),
    ),
  );
  // Read again: a company may have been created meanwhile.
  const roles = savedRoles(address);
  for (const f of found) {
    if (f?.employer) roles.employer = add(roles.employer, f.c);
    if (f?.employee) roles.employee = add(roles.employee, f.c);
  }
  save(address, roles);
  return { roles, complete };
}

/** The only role, else the one used last, else the employer's. */
export function dashboardOf(r: Roles): "/employer" | "/employee" | null {
  const emp = r.employer.length > 0;
  const wrk = r.employee.length > 0;
  if (emp && wrk) return r.last === "employee" ? "/employee" : "/employer";
  return emp ? "/employer" : wrk ? "/employee" : null;
}
