// A small path router (the host serves index.html for every path).
import { useEffect, useState } from "react";
import { leavesArea } from "./area.ts";
import { clearProblem } from "./problem.ts";

export function navigate(path: string, replace = false) {
  if (leavesArea(path)) return location[replace ? "replace" : "assign"](path);
  if (location.pathname !== path) history[replace ? "replaceState" : "pushState"](null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => {
      // Back or Forward between the demo and the wallet area.
      if (leavesArea(location.pathname)) return location.reload();
      clearProblem();
      setPath(location.pathname);
    };
    addEventListener("popstate", on);
    // A page can redirect while it mounts, before this listener exists.
    setPath(location.pathname);
    return () => removeEventListener("popstate", on);
  }, []);
  return path;
}
