import { useEffect, useState } from "react";

/** Preferences are local to this browser. Blocked storage must not break navigation. */
export function usePreference(name: string, initial: string) {
  const key = "tapfleet." + name;
  const [value, setValue] = useState<string>(() => {
    try {
      return localStorage.getItem(key) ?? initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* Session only */
    }
  }, [key, value]);
  return [value, setValue] as const;
}

export function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash;
}
