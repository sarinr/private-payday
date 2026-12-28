// A small path router (the host serves index.html for every path).
import { useEffect, useState } from "react";
import { clearProblem } from "./problem.ts";

export function navigate(path: string, replace = false) {
  if (location.pathname !== path) history[replace ? "replaceState" : "pushState"](null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => {
      clearProblem();
      setPath(location.pathname);
    };
    addEventListener("popstate", on);
    return () => removeEventListener("popstate", on);
  }, []);
  return path;
}
