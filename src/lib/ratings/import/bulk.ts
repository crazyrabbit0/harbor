import { setRatingsLocalBulk } from "@/lib/ratings/store";
import type { MyRating, RatingMediaType, RatingTarget } from "@/lib/ratings/types";

export type BulkRatingItem = RatingTarget & { score: number; review?: string };
export type BulkProgress = (written: number, failed: number, note?: string) => void;

const ITEM_KEY_CAP = 200;
const TITLE_CAP = 300;
const REVIEW_CAP = 4000;
const POSTER_CAP = 600;
const POSTER_RE = /^https:\/\/[^\s<>"']+$/i;
const MEDIA_TYPES = new Set<string>(["movie", "series", "anime", "manga"]);

type Wire = {
  itemKey: string;
  mediaType: RatingMediaType;
  score: number;
  review?: string;
  title: string;
  poster?: string;
};

function cleanPoster(raw: string | undefined): string | undefined {
  const s = raw?.trim();
  return s && s.length <= POSTER_CAP && POSTER_RE.test(s) ? s : undefined;
}

function toWire(item: BulkRatingItem): Wire | null {
  const itemKey = item.itemKey?.trim() ?? "";
  if (!itemKey || itemKey.length > ITEM_KEY_CAP) return null;
  if (!MEDIA_TYPES.has(item.mediaType)) return null;
  const score = Math.round(item.score);
  if (!Number.isFinite(score) || score < 1 || score > 10) return null;
  const review = item.review?.trim().slice(0, REVIEW_CAP);
  return {
    itemKey,
    mediaType: item.mediaType,
    score,
    review: review || undefined,
    title: (item.title ?? "").replace(/\s+/g, " ").trim().slice(0, TITLE_CAP),
    poster: cleanPoster(item.poster),
  };
}

function prepare(items: BulkRatingItem[]): { wire: Wire[]; rejected: number } {
  const byKey = new Map<string, Wire>();
  let rejected = 0;
  for (const item of items) {
    const w = toWire(item);
    if (!w) {
      rejected += 1;
      continue;
    }
    byKey.set(w.itemKey, w);
  }
  return { wire: [...byKey.values()], rejected };
}

function toLocal(w: Wire, at: number): MyRating {
  return { ...w, updatedAt: at };
}

export async function importRatingsBulk(
  items: Array<RatingTarget & { score: number; review?: string }>,
  onProgress: BulkProgress,
): Promise<{ written: number; failed: number }> {
  const { wire, rejected } = prepare(items);
  const at = Date.now();
  const persisted = wire.length === 0 || setRatingsLocalBulk(wire.map((w) => toLocal(w, at)));
  const result = persisted
    ? { written: wire.length, failed: rejected }
    : { written: 0, failed: rejected + wire.length };
  onProgress(result.written, result.failed);
  return result;
}
