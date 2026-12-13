import { setRatingLocal, removeRatingLocal } from "./store";
import type { RatingTarget } from "./types";

export async function rate(
  target: RatingTarget,
  score: number,
  extra?: { review?: string; spoiler?: boolean },
): Promise<void> {
  setRatingLocal({
    itemKey: target.itemKey,
    mediaType: target.mediaType,
    score,
    review: extra?.review?.trim() || undefined,
    spoiler: extra?.spoiler || undefined,
    title: target.title,
    poster: target.poster,
    updatedAt: Date.now(),
  });
}

export async function unrate(itemKey: string): Promise<void> {
  removeRatingLocal(itemKey);
}
