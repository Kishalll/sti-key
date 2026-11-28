import { useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";

type Theme = "light" | "dark";
const ext = (globalThis as any).browser ?? (globalThis as any).chrome;
const systemTheme = (): Theme => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

// Follows WhatsApp's mode (reported by the content script) unless the header toggle picked one
export function useTheme() {
  const [waTheme, setWaTheme] = useState<Theme>(systemTheme);
  const [pref, setPref] = useState<Theme | null>(null);
  const theme = pref ?? waTheme;

  useEffect(() => {
    const storage = ext?.storage?.local;
    if (!storage) return;
    storage.get(["waTheme", "themePref"]).then((v: { waTheme?: Theme; themePref?: Theme }) => {
      if (v.waTheme) setWaTheme(v.waTheme);
      setPref(v.themePref ?? null);
    });
    const onChange = (changes: Record<string, { newValue?: any }>, area: string) => {
      if (area !== "local") return;
      if (changes.waTheme?.newValue) setWaTheme(changes.waTheme.newValue);
      if ("themePref" in changes) setPref(changes.themePref.newValue ?? null);
    };
    ext.storage.onChanged.addListener(onChange);
    return () => ext.storage.onChanged.removeListener(onChange);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Picking the same mode WhatsApp is in clears the override, so the panel follows WhatsApp again.
  // The new theme spreads out from the switch as a growing circle
  const toggle = useCallback(
    (origin: { x: number; y: number }) => {
      const next: Theme = theme === "dark" ? "light" : "dark";
      const value = next === waTheme ? null : next;
      if (value) ext?.storage?.local.set({ themePref: value });
      else ext?.storage?.local.remove("themePref");

      const apply = () => {
        document.documentElement.dataset.theme = next;
        flushSync(() => setPref(value));
      };
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!document.startViewTransition || reduce) {
        apply();
        return;
      }

      const transition = document.startViewTransition(apply);
      transition.ready.then(() => {
        const { x, y } = origin;
        const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
        document.documentElement.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: 500, easing: "cubic-bezier(0.4, 0, 0.2, 1)", pseudoElement: "::view-transition-new(root)" }
        );
      });
    },
    [theme, waTheme]
  );

  return { theme, toggle };
}
