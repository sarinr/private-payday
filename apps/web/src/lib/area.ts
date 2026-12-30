// The demo and the wallet area never share a page load: each load works on one payroll, so a demo step
// still running can't write into a wallet's payroll, or the other way round.
export type Area = "demo" | "wallet";

/** The area a path belongs to; null for the public pages, which work in either. */
export function areaOf(path: string): Area | null {
  if (/^\/demo(\/|$)/.test(path)) return "demo";
  if (/^\/(employer|employee|auditor|join)(\/|$)/.test(path)) return "wallet";
  return null;
}

/** Where an old path goes now, or null. A demo payroll already open in this tab continues in the demo. */
export function oldPath(path: string, s: { connected: boolean; demoOpen: boolean }): "/demo" | "dashboard" | null {
  if (path === "/guest") return "/demo";
  if (path === "/payroll" || path.startsWith("/payroll/")) return s.connected && !s.demoOpen ? "dashboard" : "/demo";
  return null;
}

let loaded: Area | null = null;
const here = () => (typeof location === "undefined" ? "/" : location.pathname);

/** The area of this page load, fixed the first time it is asked for. */
export function currentArea(): Area {
  return (loaded ??= areaOf(here()) ?? "wallet");
}

/** Whether going to `path` needs a new page load. */
export function leavesArea(path: string): boolean {
  const to = areaOf(path);
  const from = loaded ?? areaOf(here());
  return !!to && !!from && to !== from;
}
