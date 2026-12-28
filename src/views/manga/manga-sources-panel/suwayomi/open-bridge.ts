import { setActiveMangaSource } from "@/lib/manga/sources";
import { settleAddress } from "./servers-store";
import type { SuwayomiServer } from "./types";

export function activateServerSource(server: SuwayomiServer): void {
  const src = settleAddress(server.baseUrl);
  if (src) setActiveMangaSource(src.id);
}
