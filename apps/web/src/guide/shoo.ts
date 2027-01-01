import { useSyncExternalStore } from "react";

const KEY = "commitopsy-guide";
const listeners = new Set<() => void>();

const read = () => {
  try {
    return localStorage.getItem(KEY) !== "hidden";
  } catch {
    return true;
  }
};
let shown = read();

export function showGuide(next: boolean) {
  shown = next;
  try {
    if (next) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "hidden");
  } catch {
    // The choice still applies until this tab closes.
  }
  listeners.forEach((listener) => listener());
}

export const useGuideShown = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown
  );
