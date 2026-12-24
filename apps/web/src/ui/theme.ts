import { useSyncExternalStore } from "react";

// public/theme.js applies the same rules before the first paint.
const KEY = "commitopsy-theme";

export type ThemeChoice = "system" | "light" | "dark";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

function read(): ThemeChoice {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
}

let choice = read();

function apply() {
  const dark =
    choice === "dark" || (choice === "system" && systemDark.matches);

  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

systemDark.addEventListener("change", apply);

// Keeps other open tabs in step.
window.addEventListener("storage", (event) => {
  if (event.key !== KEY && event.key !== null) return;
  choice = read();
  apply();
  listeners.forEach((listener) => listener());
});

export function setTheme(next: ThemeChoice) {
  choice = next;

  try {
    if (next === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // The choice still applies until this tab closes.
  }

  apply();
  listeners.forEach((listener) => listener());
}

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => choice
  );
}
