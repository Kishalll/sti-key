import "fake-indexeddb/auto";
import { zipSync } from "fflate";
import { beforeEach, describe, expect, it } from "vitest";
import { importBackup, suggestTag, toQueueItem, unpackPack } from "../src/importFiles";
import { addSticker, allStickers, backupFile, deleteSticker } from "../src/stickerDb";
import { base64, pngBytes, webp, webpBytes } from "./fixtures";

beforeEach(async () => {
  for (const s of await allStickers()) await deleteSticker(s.id);
});

const pack = () =>
  new File(
    [
      zipSync({
        "pack/": new Uint8Array(),
        "pack/Greeting Hi.webp": webpBytes({ seed: 1 }),
        "pack/pulse_anim.webp": webpBytes({ animated: true, seed: 2 }),
        "pack/STK-20240101-WA0001.webp": webpBytes({ seed: 3 }),
        "pack/tray.png": pngBytes(),
        "pack/title.txt": new TextEncoder().encode("Test pack"),
        "__MACOSX/pack/._pulse_anim.webp": new Uint8Array([1, 2, 3]),
      }) as Uint8Array<ArrayBuffer>,
    ],
    "test.wastickers"
  );

const backup = (stickers: object[], app = "sti-key") =>
  new File([JSON.stringify({ app, version: 1, stickers })], "backup.json", { type: "application/json" });

describe("suggestTag", () => {
  it("turns a file name into a tag", () => {
    expect(suggestTag("pack/Greeting Hi.webp")).toBe("greeting_hi");
    expect(suggestTag("party-cat.png")).toBe("party-cat");
  });

  it("suggests nothing for WhatsApp export names", () => {
    expect(suggestTag("STK-20240101-WA0001.webp")).toBe("");
    expect(suggestTag("IMG-20231231-WA12.jpg")).toBe("");
    expect(suggestTag("VID-20231231-WA7.mp4")).toBe("");
  });
});

describe("toQueueItem", () => {
  it("only marks WebP files with an animation chunk as animated", async () => {
    expect((await toQueueItem("a.webp", webp({ animated: true }), "")).isAnimated).toBe(true);
    expect((await toQueueItem("a.webp", webp(), "")).isAnimated).toBe(false);
    expect((await toQueueItem("a.png", new Blob([pngBytes()]), "")).isAnimated).toBe(false);
  });
});

describe("unpackPack", () => {
  it("takes the stickers, with suggested tags and animation", async () => {
    const items = await unpackPack(pack(), "stickers_only");
    const byName = Object.fromEntries(items.map((i) => [i.name, i]));
    expect(Object.keys(byName).sort()).toEqual(["Greeting Hi.webp", "STK-20240101-WA0001.webp", "pulse_anim.webp"]);
    expect(byName["Greeting Hi.webp"].suggestedTag).toBe("greeting_hi");
    expect(byName["STK-20240101-WA0001.webp"].suggestedTag).toBe("");
    expect(byName["pulse_anim.webp"].isAnimated).toBe(true);
    expect(byName["pulse_anim.webp"].blob.type).toBe("image/webp");
  });

  it("takes only the images when asked", async () => {
    const items = await unpackPack(pack(), "media_only");
    expect(items.map((i) => i.name)).toEqual(["tray.png"]);
    expect(items[0].blob.type).toBe("image/png");
  });

  it("takes both, never folders, text files or Mac junk", async () => {
    const names = (await unpackPack(pack(), "both")).map((i) => i.name);
    expect(names).toHaveLength(4);
    expect(names.some((n) => n.startsWith("._") || n.endsWith(".txt") || n === "")).toBe(false);
  });

  it("explains a file that isn't a zip", async () => {
    await expect(unpackPack(new File(["not a zip"], "x.wastickers"), "both")).rejects.toThrow("isn't a valid zip");
  });
});

describe("importBackup", () => {
  it("adds stickers with their tags and dates", async () => {
    const result = await importBackup(
      backup([
        { tag: "cat", createdAt: 5, data: base64(webpBytes({ seed: 1 })) },
        { tag: "wave", createdAt: 6, data: base64(webpBytes({ animated: true, seed: 2 })) },
      ])
    );
    expect(result).toEqual({ added: 2, duplicates: 0 });
    const stored = (await allStickers()).sort((a, b) => a.createdAt - b.createdAt);
    expect(stored.map((s) => [s.tag, s.createdAt, s.isAnimated])).toEqual([
      ["cat", 5, false],
      ["wave", 6, true],
    ]);
  });

  it("skips stickers you already have, including repeats inside the file", async () => {
    await addSticker({ blob: webp({ seed: 1 }), tag: "mine", isAnimated: false });
    const result = await importBackup(
      backup([
        { tag: "cat", data: base64(webpBytes({ seed: 1 })) },
        { tag: "new", data: base64(webpBytes({ seed: 2 })) },
        { tag: "new_again", data: base64(webpBytes({ seed: 2 })) },
      ])
    );
    expect(result).toEqual({ added: 1, duplicates: 2 });
  });

  it("ignores entries that aren't WebP stickers", async () => {
    const result = await importBackup(
      backup([{ tag: "png", data: base64(pngBytes()) }, { tag: "broken" }, { tag: "ok", data: base64(webpBytes()) }])
    );
    expect(result.added).toBe(1);
  });

  it("names untagged entries untitledN", async () => {
    await importBackup(backup([{ data: base64(webpBytes()) }]));
    expect((await allStickers())[0].tag).toBe("untitled1");
  });

  it("rejects files that aren't Sti-Key backups", async () => {
    await expect(importBackup(new File(["{oops"], "x.json"))).rejects.toThrow("isn't valid JSON");
    await expect(importBackup(backup([], "other-app"))).rejects.toThrow("not a Sti-Key backup");
  });

  it("restores what backupFile wrote", async () => {
    await addSticker({ blob: webp({ seed: 1 }), tag: "cat", isAnimated: false, createdAt: 1 });
    await addSticker({ blob: webp({ animated: true, seed: 2 }), tag: "dance", isAnimated: true, createdAt: 2 });
    const { blob } = await backupFile();
    for (const s of await allStickers()) await deleteSticker(s.id);

    const result = await importBackup(new File([blob], "sti-key-backup.json"));
    expect(result).toEqual({ added: 2, duplicates: 0 });
    expect((await allStickers()).map((s) => s.tag).sort()).toEqual(["cat", "dance"]);

    expect(await importBackup(new File([blob], "again.json"))).toEqual({ added: 0, duplicates: 2 });
  });
});
