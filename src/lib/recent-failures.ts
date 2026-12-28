import { lruSet } from "./cache";

/** How long a failed answer reads as "none for now": the first time, the second and every later one. */
export const PAUSES_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** A failure this long after the last pause is a new hiccup. */
const OVER_MS = 60 * 60_000;

/** Remembers which keys had no answer. Each miss of a key makes its pause longer, as many services cannot say that there is none. */
export function recentFailures(
  max = 500,
  page: EventTarget | undefined = typeof window === "undefined" ? undefined : window,
) {
  const failed = new Map<string, { until: number; times: number }>();
  const has = (key: string): boolean => (failed.get(key)?.until ?? 0) > Date.now();
  const clear = (): void => failed.clear();
  page?.addEventListener("online", clear);
  return {
    has,
    add: (key: string): void => {
      if (has(key)) return;
      const last = failed.get(key);
      const times = last && Date.now() - last.until < OVER_MS ? last.times : 0;
      const pause = PAUSES_MS[Math.min(times, PAUSES_MS.length - 1)];
      lruSet(failed, key, { until: Date.now() + pause, times: times + 1 }, max);
    },
    /** Its last question had no answer, also when the pause is over. */
    missed: (key: string): boolean => failed.has(key),
    /** A real answer came: the next failure begins with the short pause again. */
    answered: (key: string): void => void failed.delete(key),
    clear,
  };
}
