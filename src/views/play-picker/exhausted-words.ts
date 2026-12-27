import type { PipelineResult } from "@/lib/streams/pipeline";
import type { useAddons } from "./use-addons";

type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** What came of a search for sources. */
export type SearchOutcome = {
  /** How many sources Harbor started by itself, of how many it lists and how many came at all. */
  tried: number;
  found: number;
  rawCount: number;
  /** Addons whose answer was an error. */
  down: string[];
  /** Harbor does not know all addons, or the search broke off. */
  unread: boolean;
  /** How many addons were asked. */
  addonCount: number;
  debridCount: number;
  noStreamAddon: boolean;
};

export function searchOutcome(
  { addons, noStreamAddon, unreadAddons }: ReturnType<typeof useAddons>,
  result: PipelineResult | null,
  counts: Pick<SearchOutcome, "tried" | "found" | "addonCount" | "debridCount">,
): SearchOutcome {
  return {
    ...counts,
    noStreamAddon,
    rawCount: (result?.raw.addon.length ?? 0) + (result?.raw.library.length ?? 0),
    down: [...new Set(result?.addonErrors?.map((e) => e.name))],
    unread: unreadAddons || !addons || !result,
  };
}

/** Nothing came, but Harbor cannot say that there is nothing. */
export function unansweredWords(t: Translate, down: string[]) {
  const headline =
    down.length === 1
      ? t("{name} could not be reached", { name: down[0] })
      : down.length > 1
        ? t("{n} sources couldn't be reached", { n: down.length })
        : t("Could not load sources");
  return {
    headline,
    words: t("So Harbor cannot tell whether this title has sources. Try again in a moment."),
  };
}

/** What to say when Harbor starts nothing by itself: the headline, what happened and what is often behind it. */
export function exhaustedWords(
  t: Translate,
  {
    title,
    tried,
    found,
    rawCount,
    down,
    unread,
    addonCount,
    debridCount,
    noStreamAddon,
  }: SearchOutcome & { title: string },
): { headline: string; words: string; reasons: string[]; addonsMayHelp: boolean } {
  const plain = { reasons: [], addonsMayHelp: false };
  const noKey = t("A debrid key (TorBox, Real-Debrid and others) is missing or has expired.");
  if (tried > 0) {
    return {
      headline: t("No source played"),
      words: t("Harbor tried the sources it found for {title} and none of them played.", {
        title,
      }),
      reasons: [
        debridCount > 0 ? t("Your debrid subscription has expired.") : noKey,
        t(
          "The provider's server could not be reached. It may be offline, or you have no connection.",
        ),
      ],
      addonsMayHelp: false,
    };
  }
  if (found > 0) {
    return {
      ...plain,
      headline: t("No source starts by itself"),
      words: t(
        "Harbor found sources for {title}, but none that it starts without asking. You can pick one yourself.",
        { title },
      ),
    };
  }
  if (rawCount > 0) {
    return {
      ...plain,
      headline: t("Strict filters dropped everything"),
      words: t(
        "Harbor blocks suspicious files and mismatched releases by default. For older shows and unusual titles this is sometimes too tight.",
      ),
    };
  }
  if (down.length > 0 || unread) return { ...plain, ...unansweredWords(t, down) };
  const headline = t("No sources found");
  if (noStreamAddon || addonCount === 0) {
    return {
      headline,
      words: noStreamAddon
        ? t("No stream addon is installed.")
        : t("No addon in use can find sources for this title."),
      reasons: [],
      addonsMayHelp: true,
    };
  }
  const reasons = [
    t("The title is too new and no source has it yet."),
    t("Older or foreign titles often need another stream addon to find anything."),
  ];
  if (debridCount === 0) reasons.push(noKey);
  return {
    headline,
    words: t("No addon has a source for {title}.", { title }),
    reasons,
    addonsMayHelp: true,
  };
}
