// The demo and the wallet area never share a page load: each load works on one payroll, so a demo step
// still running can't write into a wallet's payroll, or the other way round.
export type Area = "demo" | "wallet";

/** Null for the public pages, which work in either area. */
export function areaOf(path: string): Area | null {
  if (/^\/demo(\/|$)/.test(path)) return "demo";
  if (/^\/(employer|employee|auditor|join)(\/|$)/.test(path)) return "wallet";
  return null;
}

/** Null when the path is not an old one. A demo payroll open in this tab continues in the demo. */
export function oldPath(path: string, s: { connected: boolean; demoOpen: boolean }): "/demo" | "dashboard" | null {
  if (path === "/guest") return "/demo";
  if (path === "/payroll" || path.startsWith("/payroll/")) return s.connected && !s.demoOpen ? "dashboard" : "/demo";
  return null;
}

let loaded: Area | null = null;
const here = () => (typeof location === "undefined" ? "/" : location.pathname);

/** Fixed for the page load the first time it is asked for. */
export function currentArea(): Area {
  return (loaded ??= areaOf(here()) ?? "wallet");
}

export function leavesArea(path: string): boolean {
  const to = areaOf(path);
  const from = loaded ?? areaOf(here());
  return !!to && !!from && to !== from;
}
