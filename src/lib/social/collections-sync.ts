import { safeFetch } from "@/lib/safe-fetch";
import { HARBOR_DATA_BASE } from "@/lib/config/endpoints";
import type { Collection, CollectionItem } from "@/lib/collections";

const COVER_WIDTH = 1200;
const COVER_HEIGHT = 675;
const BG_WIDTH = 1920;
const BG_HEIGHT = 1080;

function normalizeCollection(raw: unknown): Collection | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.id !== "string" || typeof e.name !== "string") return null;
  const items: CollectionItem[] = [];
  if (Array.isArray(e.items)) {
    for (const ri of e.items) {
      if (!ri || typeof ri !== "object") continue;
      const it = ri as Record<string, unknown>;
      if (typeof it.id !== "string") continue;
      items.push({
        id: it.id,
        type: it.type === "series" ? "series" : it.type === "manga" ? "manga" : "movie",
        name: typeof it.name === "string" ? it.name : "",
        poster: typeof it.poster === "string" ? it.poster : undefined,
      });
    }
  }
  const tags: string[] = [];
  if (Array.isArray(e.tags)) {
    for (const raw of e.tags) {
      if (typeof raw === "string" && raw.trim()) tags.push(raw.trim().slice(0, 24));
    }
  }
  return {
    id: e.id,
    name: e.name,
    description: typeof e.description === "string" ? e.description : undefined,
    coverImage: typeof e.coverImage === "string" && e.coverImage ? e.coverImage : undefined,
    bgImage: typeof e.bgImage === "string" && e.bgImage ? e.bgImage : undefined,
    tags: tags.length ? tags.slice(0, 8) : undefined,
    shared: e.shared === true ? true : undefined,
    numbered: e.numbered === true ? true : undefined,
    items,
    createdAt: typeof e.createdAt === "number" ? e.createdAt : 0,
    updatedAt: typeof e.updatedAt === "number" ? e.updatedAt : 0,
  };
}

export type CommunityCollection = Collection & {
  handle: string;
  displayName: string;
  avatarUrl?: string;
};

function normalizeCommunityCollection(raw: unknown): CommunityCollection | null {
  const base = normalizeCollection(raw);
  if (!base) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.handle !== "string" || !e.handle) return null;
  return {
    ...base,
    handle: e.handle,
    displayName:
      typeof e.displayName === "string" && e.displayName.trim() ? e.displayName : e.handle,
    avatarUrl: typeof e.avatarUrl === "string" ? e.avatarUrl : undefined,
  };
}

// The community feed is the read-only data/collections/index.json in this repo (collections join by pull request).
const COMMUNITY_INDEX = `${HARBOR_DATA_BASE}/collections/index.json`;

export async function fetchCommunityCollections(
  signal?: AbortSignal,
): Promise<CommunityCollection[]> {
  const res = await safeFetch(COMMUNITY_INDEX, { cache: "no-cache", signal });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`community collections ${res.status}`);
  const data = (await res.json()) as { collections?: unknown } | null;
  if (!Array.isArray(data?.collections)) throw new Error("Invalid community collection feed");
  return data.collections
    .map(normalizeCommunityCollection)
    .filter((item): item is CommunityCollection => item !== null);
}

export const COMMUNITY_COLLECTION_PAGE_SIZE = 24;
export type CommunityCollectionPage = {
  collections: CommunityCollection[];
  nextCursor: string | null;
};

/** The feed is one static file, so it comes back as a single cursorless batch the hub reveals a page at a time. */
export async function fetchCommunityCollectionsPage(
  _cursor: string | null = null,
  signal?: AbortSignal,
): Promise<CommunityCollectionPage> {
  return { collections: await fetchCommunityCollections(signal), nextCursor: null };
}

async function fileToWebp(file: File, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("That image could not be read."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");
    const scale = Math.max(width / img.width, height / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/webp", 0.9),
    );
    if (!blob) throw new Error("Could not process image.");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.readAsDataURL(blob);
  });
}

export async function fileToCollectionCover(file: File): Promise<string> {
  return blobToDataUrl(await fileToWebp(file, COVER_WIDTH, COVER_HEIGHT));
}

export async function fileToCollectionBackground(file: File): Promise<string> {
  return blobToDataUrl(await fileToWebp(file, BG_WIDTH, BG_HEIGHT));
}
