import { useMemo, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import {
  EmptyState,
  FilteredOutState,
  NoSourcesState,
  TheatresEmptyState,
  UnansweredState,
} from "./empty-states";
import { SourceOutages } from "./source-outages";
import type { usePipelineResult } from "./use-pipeline-result";

type PipelineResult = ReturnType<typeof usePipelineResult>["result"];

export function PickerEmptyLadder({
  meta,
  result,
  addonsSettled,
  pipelineDone,
  streamIds,
  debridCount,
  addonCount,
  noStreamAddon,
  unreadAddons,
  allCount,
  rawCount,
  strictMode,
  forceShowAll,
  onOpenLibrarySettings,
  onOpenStreamingSettings,
  onBrowseAddons,
  onShowAll,
  onSearchWider,
}: {
  meta: Meta;
  result: PipelineResult;
  addonsSettled: boolean;
  pipelineDone: boolean;
  streamIds: string[] | null;
  debridCount: number;
  /** How many addons were asked. */
  addonCount: number;
  noStreamAddon: boolean;
  unreadAddons: boolean;
  allCount: number;
  rawCount: number;
  strictMode: boolean;
  forceShowAll: boolean;
  onOpenLibrarySettings: () => void;
  onOpenStreamingSettings: () => void;
  onBrowseAddons: (() => void) | null;
  onShowAll: () => void;
  onSearchWider: () => void;
}) {
  const t = useT();
  const [openedAt] = useState(Date.now);
  const isStillInTheatres = useMemo(() => {
    if (!result || meta.type !== "movie") return false;
    if (allCount > 0) return false;
    if (rawCount === 0) return false;
    const recentRelease = (() => {
      if (meta.releaseDate) {
        const d = new Date(meta.releaseDate);
        if (!Number.isNaN(d.getTime())) {
          const days = (openedAt - d.getTime()) / (1000 * 60 * 60 * 24);
          return days >= -30 && days < 90;
        }
      }
      return meta.inTheaters === true;
    })();
    if (!recentRelease) return false;
    const rejected = result.rejected;
    const trashRejections = rejected.filter(
      (r) =>
        r.reason.startsWith("cinema-window-") ||
        r.reason.startsWith("scam-score-") ||
        r.reason.startsWith("size-too-small-") ||
        r.reason === "dead-torrent-zero-seeders" ||
        r.reason.startsWith("suspicious-extension:"),
    ).length;
    return trashRejections >= Math.max(3, Math.floor(rawCount * 0.5));
  }, [result, meta.type, meta.inTheaters, meta.releaseDate, allCount, rawCount]);

  const down = [...new Set(result?.addonErrors?.map((e) => e.name))];
  const unanswered = rawCount === 0 && (unreadAddons || down.length > 0);
  const unequipped = (noStreamAddon || addonCount === 0) && rawCount === 0 && !unanswered;

  return (
    <>
      {addonsSettled && allCount === 0 && <SourceOutages />}
      {addonsSettled && !!streamIds?.length && allCount === 0 && unanswered && (
        <UnansweredState down={down} />
      )}
      {addonsSettled && (!streamIds || streamIds.length === 0) && (
        <EmptyState
          message={t(
            "Harbor couldn't resolve a usable ID for this title. Add a TMDB key in Library settings or sign in to Stremio to broaden coverage.",
          )}
          action={{ label: t("Open Library settings"), onClick: onOpenLibrarySettings }}
        />
      )}
      {addonsSettled && !!streamIds?.length && allCount === 0 && unequipped && (
        <EmptyState
          message={
            noStreamAddon
              ? t("No stream addon is installed.")
              : t("No addon in use can find sources for this title.")
          }
          action={
            onBrowseAddons ? { label: t("Browse addons"), onClick: onBrowseAddons } : undefined
          }
        />
      )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        debridCount === 0 &&
        !unanswered &&
        !unequipped &&
        allCount === 0 && (
          <EmptyState
            message={t(
              "No playable streams turned up and no debrid is configured. Real-Debrid, TorBox, AllDebrid, Premiumize or Debrid-Link will unlock raw torrent results. Some addons bake debrid in and play without your own keys.",
            )}
            action={{ label: t("Set up a debrid"), onClick: onOpenStreamingSettings }}
          />
        )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        allCount === 0 &&
        debridCount > 0 &&
        rawCount === 0 &&
        !unanswered &&
        !unequipped && (
          <NoSourcesState
            onBrowseAddons={onBrowseAddons}
            addonCount={addonCount}
            streamIds={streamIds}
            isAnime={meta.id.startsWith("kitsu:") || meta.id.startsWith("mal:")}
          />
        )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        allCount === 0 &&
        debridCount > 0 &&
        rawCount > 0 &&
        isStillInTheatres && (
          <TheatresEmptyState meta={meta} onShowAll={onShowAll} showingAll={forceShowAll} />
        )}
      {addonsSettled &&
        streamIds &&
        streamIds.length > 0 &&
        allCount === 0 &&
        debridCount > 0 &&
        rawCount > 0 &&
        !isStillInTheatres && (
          <FilteredOutState
            rawCount={rawCount}
            rejected={result?.rejected ?? []}
            strictMode={strictMode || !forceShowAll}
            onSearchWider={onSearchWider}
          />
        )}

      {pipelineDone && allCount > 0 && allCount <= 2 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/30 bg-amber-300/[0.06] px-5 py-3.5 text-[13px] text-ink">
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="font-semibold text-amber-200">
              {allCount === 1
                ? t("Only 1 source after filtering")
                : t("Only 2 sources after filtering")}
            </p>
            <p className="text-[12.5px] leading-snug text-ink-muted">
              {allCount === 1
                ? t(
                    "Clean releases for this title haven't surfaced yet. The result below may not match the title you're looking for, so confirm the filename and size before playing.",
                  )
                : t(
                    "Clean releases for this title are still scarce. Confirm the filename and size before playing.",
                  )}
              {rawCount - allCount > 0 && !forceShowAll && (
                <>
                  {" "}
                  {rawCount - allCount === 1
                    ? t("Harbor dropped {n} suspicious or mismatched result.", {
                        n: rawCount - allCount,
                      })
                    : t("Harbor dropped {n} suspicious or mismatched results.", {
                        n: rawCount - allCount,
                      })}
                </>
              )}
            </p>
          </div>
          {rawCount - allCount > 0 && !forceShowAll && (
            <button
              onClick={onShowAll}
              className="shrink-0 rounded-full border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-[12.5px] font-semibold text-amber-100 transition-[transform,background-color] hover:scale-[1.02] hover:bg-amber-300/20 active:scale-[0.98]"
            >
              {t("Show everything anyway")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
