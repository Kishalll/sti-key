// Reading files the user adds: single images, sticker packs and Sti-Key backups. Kept apart from
// the importer screen so tests can use it directly.
import { unzipSync } from "fflate";
import { addSticker, allStickers, fileHash, isAnimatedWebp, isWebp } from "./stickerDb";

export type FilterMode = "stickers_only" | "media_only" | "both";

// One file waiting for its tag: a single pick or one entry of an unpacked pack
export interface QueueItem {
  id: string;
  name: string;
  blob: Blob;
  isAnimated: boolean;
  suggestedTag: string;
}

export const IMAGE_TYPES: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
export const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

// Pack files named like WhatsApp exports ("STK-20240101-WA0001") make useless tags
export function suggestTag(name: string): string {
  const base = name.replace(/^.*\//, "").replace(/\.[^.]+$/, "");
  if (/^(?:STK|IMG|VID)-\d{8}-WA\d+/i.test(base)) return "";
  return base.toLowerCase().replace(/[^a-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
}

export async function toQueueItem(name: string, blob: Blob, suggestedTag: string): Promise<QueueItem> {
  return { id: crypto.randomUUID(), name, blob, suggestedTag, isAnimated: (await isWebp(blob)) && (await isAnimatedWebp(blob)) };
}

// .zip / .wastickers are plain zip files: WebP stickers (already WhatsApp-ready) plus tray icons
export async function unpackPack(file: File, mode: FilterMode): Promise<QueueItem[]> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new Error("Couldn't unpack that file, it isn't a valid zip.");
  }
  const wanted = (ext: string) =>
    mode === "stickers_only" ? ext === "webp" : mode === "media_only" ? ext !== "webp" && ext in IMAGE_TYPES : ext in IMAGE_TYPES;
  const items: QueueItem[] = [];
  for (const [path, data] of Object.entries(entries)) {
    const ext = extOf(path);
    if (path.endsWith("/") || path.includes("__MACOSX") || path.endsWith(".DS_Store") || !wanted(ext)) continue;
    items.push(await toQueueItem(path.split("/").pop()!, new Blob([data as Uint8Array<ArrayBuffer>], { type: IMAGE_TYPES[ext] }), suggestTag(path)));
  }
  return items;
}

// Sti-Key backup file: every sticker as base64 WebP (made by "Back up library", see backupFile)
export async function importBackup(file: File): Promise<{ added: number; duplicates: number }> {
  let parsed: any;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new Error("That file isn't valid JSON.");
  }
  if (parsed?.app !== "sti-key" || !Array.isArray(parsed.stickers)) throw new Error("That's not a Sti-Key backup file.");
  const known = new Set(await Promise.all((await allStickers()).map((s) => fileHash(s.blob))));
  let added = 0;
  let duplicates = 0;
  for (const item of parsed.stickers) {
    if (typeof item?.data !== "string") continue;
    const blob = await (await fetch(`data:image/webp;base64,${item.data}`)).blob();
    if (!(await isWebp(blob))) continue;
    const hash = await fileHash(blob);
    if (known.has(hash)) {
      duplicates++;
      continue;
    }
    known.add(hash);
    await addSticker({
      blob,
      tag: typeof item.tag === "string" ? item.tag : "",
      isAnimated: await isAnimatedWebp(blob),
      createdAt: Number(item.createdAt) || undefined,
    });
    added++;
  }
  return { added, duplicates };
}
