import "fake-indexeddb/auto";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  addSticker,
  allStickers,
  backupFile,
  deleteSticker,
  fileHash,
  isAnimatedWebp,
  isWebp,
  nextUntitledTag,
  normalizeTag,
  renameSticker,
  searchStickers,
  stats,
} from "../src/stickerDb";
import { pngBytes, webp, webpBytes } from "./fixtures";

beforeEach(async () => {
  for (const s of await allStickers()) await deleteSticker(s.id);
});

describe("normalizeTag", () => {
  it("trims, lowercases and turns spaces into underscores", () => {
    expect(normalizeTag("  Cat  Laugh ")).toBe("cat_laugh");
    expect(normalizeTag("OK")).toBe("ok");
  });
});

describe("searchStickers", () => {
  it("puts exact tags first, then prefixes, then substrings", async () => {
    await addSticker({ blob: webp({ seed: 1 }), tag: "scary_cat", isAnimated: false, createdAt: 3 });
    await addSticker({ blob: webp({ seed: 2 }), tag: "cat_laugh", isAnimated: false, createdAt: 2 });
    await addSticker({ blob: webp({ seed: 3 }), tag: "cat", isAnimated: false, createdAt: 1 });
    await addSticker({ blob: webp({ seed: 4 }), tag: "dog", isAnimated: false, createdAt: 4 });

    const tags = (await searchStickers("cat")).map((s) => s.tag);
    expect(tags).toEqual(["cat", "cat_laugh", "scary_cat"]);
  });

  it("returns everything newest first for an empty query", async () => {
    await addSticker({ blob: webp({ seed: 1 }), tag: "old", isAnimated: false, createdAt: 1 });
    await addSticker({ blob: webp({ seed: 2 }), tag: "new", isAnimated: false, createdAt: 2 });
    expect((await searchStickers("")).map((s) => s.tag)).toEqual(["new", "old"]);
  });

  it("matches the query the way tags are stored", async () => {
    await addSticker({ blob: webp(), tag: "cat_laugh", isAnimated: false });
    expect(await searchStickers("Cat Laugh")).toHaveLength(1);
  });
});

describe("untitled names", () => {
  it("starts at untitled1 and fills the lowest gap", async () => {
    expect(await nextUntitledTag()).toBe("untitled1");
    await addSticker({ blob: webp({ seed: 1 }), tag: "untitled1", isAnimated: false });
    await addSticker({ blob: webp({ seed: 2 }), tag: "untitled3", isAnimated: false });
    expect(await nextUntitledTag()).toBe("untitled2");
  });

  it("names a sticker added without a tag", async () => {
    const first = await addSticker({ blob: webp({ seed: 1 }), isAnimated: false });
    const second = await addSticker({ blob: webp({ seed: 2 }), tag: "   ", isAnimated: false });
    expect([first.tag, second.tag]).toEqual(["untitled1", "untitled2"]);
  });
});

describe("rename and delete", () => {
  it("renames with the same tag rules", async () => {
    const s = await addSticker({ blob: webp(), tag: "a", isAnimated: false });
    expect((await renameSticker(s.id, " Party Cat ")).tag).toBe("party_cat");
    expect((await searchStickers("party_cat"))[0].id).toBe(s.id);
  });

  it("refuses an empty tag or an unknown sticker", async () => {
    const s = await addSticker({ blob: webp(), tag: "a", isAnimated: false });
    await expect(renameSticker(s.id, "   ")).rejects.toThrow();
    await expect(renameSticker("nope", "b")).rejects.toThrow();
  });

  it("deletes and updates the stats", async () => {
    const a = await addSticker({ blob: webp({ seed: 1 }), tag: "cat", isAnimated: false });
    await addSticker({ blob: webp({ seed: 2 }), tag: "cat", isAnimated: false });
    await addSticker({ blob: webp({ seed: 3 }), tag: "dog", isAnimated: false });
    expect(await stats()).toEqual({ totalStickers: 3, uniqueTags: 2 });
    await deleteSticker(a.id);
    expect(await stats()).toEqual({ totalStickers: 2, uniqueTags: 2 });
  });
});

describe("file checks", () => {
  it("tells WebP from other files and spots animation", async () => {
    expect(await isWebp(webp())).toBe(true);
    expect(await isWebp(new Blob([pngBytes()]))).toBe(false);
    expect(await isAnimatedWebp(webp({ animated: true }))).toBe(true);
    expect(await isAnimatedWebp(webp())).toBe(false);
  });

  it("hashes like WhatsApp's filehash: base64 SHA-256 of the file", async () => {
    const bytes = webpBytes({ seed: 7 });
    const expected = createHash("sha256").update(bytes).digest("base64");
    expect(await fileHash(new Blob([bytes]))).toBe(expected);
  });
});

describe("backupFile", () => {
  it("writes every sticker oldest first, in the format the importer reads", async () => {
    const newer = webpBytes({ seed: 2 });
    await addSticker({ blob: new Blob([newer]), tag: "new", isAnimated: false, createdAt: 20 });
    await addSticker({ blob: webp({ seed: 1 }), tag: "old", isAnimated: false, createdAt: 10 });

    const { blob, count } = await backupFile();
    const parsed = JSON.parse(await blob.text());

    expect(count).toBe(2);
    expect(parsed.app).toBe("sti-key");
    expect(parsed.version).toBe(1);
    expect(parsed.stickers.map((s: { tag: string }) => s.tag)).toEqual(["old", "new"]);
    expect(parsed.stickers[1].createdAt).toBe(20);
    expect(Buffer.from(parsed.stickers[1].data, "base64")).toEqual(Buffer.from(newer));
  });
});
