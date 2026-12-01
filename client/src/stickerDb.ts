// The sticker library, kept in the extension's own IndexedDB. Used by the side panel and the
// background script (same extension origin, same database).

export interface Sticker {
  id: string;
  tag: string;
  isAnimated: boolean;
  size: number;
  createdAt: number;
  blob: Blob;
}

const DB_NAME = "sti-key";
const STORE = "stickers";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" }).createIndex("tag", "tag");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = work(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, "_");
}

export function allStickers(): Promise<Sticker[]> {
  return run("readonly", (s) => s.getAll() as IDBRequest<Sticker[]>);
}

export function getSticker(id: string): Promise<Sticker | undefined> {
  return run("readonly", (s) => s.get(id) as IDBRequest<Sticker | undefined>);
}

// Exact tag first, then tags starting with the query, then tags containing it. Newest first in each
export async function searchStickers(query: string): Promise<Sticker[]> {
  const all = (await allStickers()).sort((a, b) => b.createdAt - a.createdAt);
  const q = normalizeTag(query);
  if (!q) return all;
  return [
    ...all.filter((s) => s.tag === q),
    ...all.filter((s) => s.tag !== q && s.tag.startsWith(q)),
    ...all.filter((s) => !s.tag.startsWith(q) && s.tag.includes(q)),
  ];
}

export async function stats(): Promise<{ totalStickers: number; uniqueTags: number }> {
  const all = await allStickers();
  return { totalStickers: all.length, uniqueTags: new Set(all.map((s) => s.tag)).size };
}

export async function nextUntitledTag(): Promise<string> {
  const tags = new Set((await allStickers()).map((s) => s.tag));
  let i = 1;
  while (tags.has(`untitled${i}`)) i++;
  return `untitled${i}`;
}

export async function addSticker(input: { blob: Blob; tag?: string; isAnimated: boolean; createdAt?: number }): Promise<Sticker> {
  const tag = normalizeTag(input.tag || "") || (await nextUntitledTag());
  const sticker: Sticker = {
    id: crypto.randomUUID(),
    tag,
    isAnimated: input.isAnimated,
    size: input.blob.size,
    createdAt: input.createdAt ?? Date.now(),
    blob: input.blob,
  };
  await run("readwrite", (s) => s.put(sticker));
  return sticker;
}

export async function renameSticker(id: string, tag: string): Promise<Sticker> {
  const sticker = await getSticker(id);
  const clean = normalizeTag(tag);
  if (!sticker || !clean) throw new Error("Can't rename that sticker.");
  const updated = { ...sticker, tag: clean };
  await run("readwrite", (s) => s.put(updated));
  return updated;
}

export async function deleteSticker(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}

// Animated WebP files carry an ANIM chunk near the start
export async function isAnimatedWebp(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  return new TextDecoder("latin1").decode(head).includes("ANIM");
}

export async function isWebp(blob: Blob): Promise<boolean> {
  const head = new TextDecoder("latin1").decode(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
  return head.startsWith("RIFF") && head.slice(8, 12) === "WEBP";
}

// Same format as WhatsApp's own filehash (base64 SHA-256 of the file), so an export can skip
// stickers you already have before downloading them
export async function fileHash(blob: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return btoa(String.fromCharCode(...digest));
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// Every sticker and tag in one JSON file, the format "Add stickers" imports
export async function backupFile(): Promise<{ blob: Blob; count: number }> {
  const all = (await allStickers()).sort((a, b) => a.createdAt - b.createdAt);
  const stickers = await Promise.all(
    all.map(async (s) => ({ tag: s.tag, createdAt: s.createdAt, data: toBase64(new Uint8Array(await s.blob.arrayBuffer())) }))
  );
  const json = JSON.stringify({ app: "sti-key", version: 1, exportedAt: new Date().toISOString(), stickers });
  return { blob: new Blob([json], { type: "application/json" }), count: stickers.length };
}
