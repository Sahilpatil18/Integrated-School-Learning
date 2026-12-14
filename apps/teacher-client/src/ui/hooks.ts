import { useEffect, useState } from "react";

/** Load async data and reload when deps change. Keeps the previous value while reloading (no flicker). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): T | undefined {
  const [v, setV] = useState<T>();
  useEffect(() => {
    let alive = true;
    void fn().then((x) => alive && setV(x));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return v;
}

/** Animate a navigation with the View Transitions API where supported. */
export function transition(update: () => void): void {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (d.startViewTransition && !reduce) d.startViewTransition(update);
  else update();
}

export function haptic(ms = 12): void {
  try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
}

export const todayPrefix = () => new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD

export function greetingKey(): "greeting_morning" | "greeting_afternoon" | "greeting_evening" {
  const h = new Date().getHours();
  return h < 12 ? "greeting_morning" : h < 17 ? "greeting_afternoon" : "greeting_evening";
}

export function timeOf(iso: string): string {
  return iso.slice(11, 16);
}
