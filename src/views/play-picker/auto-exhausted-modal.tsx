import type { Meta } from "@/lib/cinemeta";
import { type PlayEpisode, useViewActions } from "@/lib/view";
import { parseKitsuId } from "@/lib/providers/kitsu";
import { splitFranchiseDisplaySeason } from "@/lib/streams/anime-identity-core";
import { useT } from "@/lib/i18n";
import { openUrl } from "@/lib/window";

export function AutoExhaustedModal({
  meta,
  episode,
  absoluteEpisode,
  triedCount,
  onBrowseManually,
}: {
  meta: Meta;
  episode?: PlayEpisode;
  absoluteEpisode?: number | null;
  triedCount: number;
  onBrowseManually: () => void;
}) {
  const { goBack } = useViewActions();
  const t = useT();
  const title = meta.name ?? t("this title");
  const partSeason = episode
    ? (splitFranchiseDisplaySeason(parseKitsuId(episode.kitsuStreamId ?? "")) ??
      splitFranchiseDisplaySeason(parseKitsuId(meta.id)))
    : null;
  const epSuffix = episode
    ? absoluteEpisode != null
      ? ` E${absoluteEpisode}`
      : partSeason != null
        ? ` S${partSeason}E${String(episode.episode).padStart(2, "0")}`
        : ` S${episode.imdbSeason ?? episode.season}E${String(episode.imdbEpisode ?? episode.episode).padStart(2, "0")}`
    : "";
  const subject = `Harbor: no working stream for ${title}${epSuffix}`;
  const body =
    `Title: ${title}${epSuffix}\n` +
    `IMDb: ${meta.id ?? ""}\n` +
    `Streams tried: ${triedCount}\n` +
    `\nWhat happened: Harbor could not find a working stream automatically.\n` +
    `\n(Add any extra detail here)`;
  const reportUrl = `https://github.com/crazyrabbit0/harbor/issues/new?title=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return (
    <main className="fixed inset-0 z-[120] flex items-center justify-center overflow-hidden bg-black px-6">
      <div className="w-full max-w-md rounded-2xl bg-elevated p-8 ring-1 ring-edge-soft">
        <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-ink-subtle">
          Harbor
        </p>
        <h2 className="mt-3 text-start text-[24px] font-semibold leading-tight text-ink" dir="auto">
          {t("We could not find a working stream")}
        </h2>
        <p className="mt-3 text-start text-[14px] leading-relaxed text-ink-muted" dir="auto">
          {t(
            "Harbor checked every available source for {title}{epSuffix} and none of them played. The most common reasons:",
            { title, epSuffix },
          )}
        </p>
        <ul
          className="mt-3 space-y-1.5 text-start text-[13.5px] leading-relaxed text-ink-muted"
          dir="auto"
        >
          <li dir="auto">
            {t("· A debrid key (TorBox, Real-Debrid, etc.) is missing or expired.")}
          </li>
          <li dir="auto">{t("· No stream addon is installed yet.")}</li>
          <li dir="auto">{t("· This title is too new and no source has it cached yet.")}</li>
        </ul>
        <div className="mt-7 flex flex-col gap-2.5">
          <button
            onClick={onBrowseManually}
            className="flex h-11 items-center justify-center rounded-full bg-ink text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90"
          >
            {t("Browse streams manually")}
          </button>
          <button
            onClick={() => openUrl(reportUrl)}
            className="flex h-11 items-center justify-center rounded-full bg-elevated text-[13.5px] font-medium text-ink ring-1 ring-edge-soft transition-colors hover:bg-raised"
          >
            {t("Report a bug")}
          </button>
          <button
            onClick={goBack}
            className="mt-1 text-[12.5px] text-ink-subtle transition-colors hover:text-ink-muted"
          >
            {t("Back")}
          </button>
        </div>
      </div>
    </main>
  );
}
