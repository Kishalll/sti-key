import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { addStickers, expect, png, sent, test } from "./fixtures";
import { webpBytes } from "../test/fixtures";

// Decodes the only sticker in the library the way WhatsApp would see it
const storedSticker = (panel: Page) =>
  panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => {
      const req = indexedDB.open("sti-key", 1);
      req.onsuccess = () => done(req.result);
    });
    const [sticker] = await new Promise<any[]>((done) => {
      const req = db.transaction("stickers").objectStore("stickers").getAll();
      req.onsuccess = () => done(req.result);
    });
    db.close();
    const image = await createImageBitmap(sticker.blob);
    const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const pixel = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
    return {
      type: sticker.blob.type, size: sticker.blob.size, width: image.width, height: image.height,
      corner: pixel(2, 2), center: pixel(256, 256), top: pixel(256, 8),
    };
  });

const openAdd = (panel: Page) => panel.getByRole("button", { name: "Add", exact: true }).click();

async function pickImage(panel: Page, width: number, height: number) {
  await openAdd(panel);
  await panel.locator("input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png(width, height) });
}

async function saveAs(panel: Page, tag: string) {
  await panel.getByLabel("Tag", { exact: true }).fill(tag);
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel.getByRole("button", { name: `Send \\${tag}` })).toBeVisible();
}

test.describe("Library", () => {
  test.beforeEach(async ({ panel }) => {
    await addStickers(panel, ["cat", "dog"]);
  });

  test("a click sends to the open chat", async ({ panel, whatsapp }) => {
    await panel.getByRole("button", { name: "Send \\dog" }).click();
    await expect.poll(() => sent(whatsapp)).toEqual([
      { chat: "board@g.us", quoted: null, asSticker: true, bytes: [...webpBytes({ seed: 2 })] },
    ]);
  });

  test("a click replies when a reply is open", async ({ panel, whatsapp }) => {
    await whatsapp.getByRole("button", { name: "Reply to text" }).click();
    await panel.getByRole("button", { name: "Send \\cat" }).click();
    await expect.poll(async () => (await sent(whatsapp))[0]?.quoted).toBe("TEXT");
  });

  test("search and the tag list filter the grid", async ({ panel }) => {
    const grid = panel.getByRole("button", { name: /^Send / });
    await panel.getByLabel("Search tags").fill("do");
    await expect(grid).toHaveCount(1);
    await panel.getByLabel("Clear search").click();
    await expect(grid).toHaveCount(2);
    await panel.getByRole("button", { name: /See all tags/ }).click();
    await panel.getByLabel("All tags").getByRole("button", { name: "\\cat 1" }).click();
    await expect(panel.getByLabel("Search tags")).toHaveValue("cat");
    await expect(grid).toHaveCount(1);
  });

  test("rename keeps the sticker under its new tag", async ({ panel }) => {
    await panel.getByRole("button", { name: "Rename \\cat" }).click();
    await panel.getByLabel("New tag").fill("Party Cat");
    await panel.getByLabel("New tag").press("Enter");
    await expect(panel.getByRole("button", { name: "Send \\party_cat" })).toBeVisible();
  });

  test("a click that only cancels a delete doesn't send", async ({ panel, whatsapp }) => {
    await panel.getByRole("button", { name: "Delete \\cat" }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete" })).toBeVisible();
    await panel.getByRole("button", { name: "Send \\dog" }).click();
    await expect(panel.getByRole("button", { name: "Confirm delete" })).toHaveCount(0);
    expect(await sent(whatsapp)).toEqual([]);
  });

  test("a click that only cancels a rename doesn't send", async ({ panel, whatsapp }) => {
    await panel.getByRole("button", { name: "Rename \\cat" }).click();
    await panel.getByRole("button", { name: "Send \\dog" }).click();
    await expect(panel.getByLabel("New tag")).toHaveCount(0);
    expect(await sent(whatsapp)).toEqual([]);
  });

  test("delete takes a second click", async ({ panel }) => {
    await panel.getByRole("button", { name: "Delete \\cat" }).click();
    await panel.getByRole("button", { name: "Confirm delete" }).click();
    await expect(panel.getByRole("button", { name: "Send \\cat" })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Send \\dog" })).toBeVisible();
  });

  test("a backup downloads and restores without duplicates", async ({ panel }) => {
    await openAdd(panel);
    const download = panel.waitForEvent("download");
    await panel.getByRole("button", { name: /Back up library/ }).click();
    const file = await (await download).path();
    expect(JSON.parse(readFileSync(file, "utf8")).stickers).toHaveLength(2);
    await panel.locator("input[type=file]").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: readFileSync(file) });
    await expect(panel.getByText("Nothing new, 2 already in your library")).toBeVisible();
  });
});

test.describe("Making stickers", () => {
  test("Whole keeps the picture and leaves clear space", async ({ panel }) => {
    await pickImage(panel, 800, 400);
    await saveAs(panel, "wide");
    const s = await storedSticker(panel);
    expect(s).toMatchObject({ type: "image/webp", width: 512, height: 512 });
    expect(s.size).toBeLessThanOrEqual(100 * 1024);
    expect(s.corner[3]).toBe(0);
    expect(s.center[3]).toBe(255);
  });

  test("Save needs a tag", async ({ panel }) => {
    await pickImage(panel, 100, 100);
    await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await panel.getByLabel("Tag", { exact: true }).fill("x");
    await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  });

  test("Circle clears the corners", async ({ panel }) => {
    await pickImage(panel, 600, 600);
    await panel.getByRole("radio", { name: "Circle" }).click();
    await saveAs(panel, "round");
    const s = await storedSticker(panel);
    expect(s.corner[3]).toBe(0);
    expect(s.center[3]).toBe(255);
    expect(s.top[3]).toBe(255);
  });

  test("Square fills the sticker", async ({ panel }) => {
    await pickImage(panel, 800, 400);
    await panel.getByRole("radio", { name: "Square" }).click();
    await saveAs(panel, "full");
    expect((await storedSticker(panel)).corner[3]).toBe(255);
  });

  test("White outline draws a white ring", async ({ panel }) => {
    await pickImage(panel, 600, 600);
    await panel.getByRole("radio", { name: "Circle" }).click();
    await panel.getByRole("switch", { name: "White outline" }).click();
    await saveAs(panel, "ring");
    const [r, g, b, a] = (await storedSticker(panel)).top;
    expect(a).toBe(255);
    expect(Math.min(r, g, b)).toBeGreaterThan(220);
  });

  test("Freehand keeps what's inside the line", async ({ panel }) => {
    await pickImage(panel, 600, 600);
    await panel.getByRole("radio", { name: "Freehand" }).click();
    await panel.getByLabel("Tag", { exact: true }).fill("tri");
    await expect(panel.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    const box = (await panel.getByAltText("Sticker preview").boundingBox())!;
    const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
    await panel.mouse.move(cx, cy - 80);
    await panel.mouse.down();
    await panel.mouse.move(cx + 80, cy + 80, { steps: 10 });
    await panel.mouse.move(cx - 80, cy + 80, { steps: 10 });
    await panel.mouse.up();
    await saveAs(panel, "tri");
    const s = await storedSticker(panel);
    expect(s.corner[3]).toBe(0);
    expect(s.center[3]).toBe(255);
  });
});

test.describe("From WhatsApp", () => {
  test("counts distinct stickers and imports them once", async ({ panel }) => {
    await openAdd(panel);
    await expect(panel.getByRole("radio", { name: "Favourites 2" })).toBeEnabled();
    await panel.getByRole("radio", { name: "This chat 2" }).click();
    await panel.getByRole("button", { name: "Import all" }).click();
    await expect(panel.getByText("Imported 2", { exact: true })).toBeVisible();
    await openAdd(panel);
    await panel.getByRole("radio", { name: "This chat 2" }).click();
    await panel.getByRole("button", { name: "Import all" }).click();
    await expect(panel.getByText("Nothing new, 2 already in your library")).toBeVisible();
  });

  test("This chat follows a chat switch", async ({ panel, whatsapp }) => {
    await openAdd(panel);
    await expect(panel.getByRole("radio", { name: "This chat 2" })).toBeEnabled();
    await whatsapp.getByRole("button", { name: "Switch chat" }).click();
    await expect(panel.getByRole("radio", { name: "This chat 0" })).toBeDisabled();
  });

  test("Review one by one opens the tag card", async ({ panel }) => {
    await openAdd(panel);
    await panel.getByRole("button", { name: "Review one by one" }).click();
    await expect(panel.getByText("1 of 2")).toBeVisible();
    await panel.getByRole("button", { name: "Skip" }).click();
    await expect(panel.getByText("1 of 1")).toBeVisible();
  });
});
