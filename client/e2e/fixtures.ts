import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, crc32 } from "node:zlib";
import { webpBytes } from "../test/fixtures";

const here = dirname(fileURLToPath(import.meta.url));
const EXTENSION = resolve(here, "../../dist/chrome");
const FAKE_WHATSAPP = readFileSync(resolve(here, "fake-whatsapp.html"), "utf8");

export interface Sent {
  chat: string;
  quoted: string | null;
  asSticker: boolean;
  bytes: number[];
}

// Real Chromium with the packaged Chrome build. Every web request is answered here, so nothing can
// reach WhatsApp
export const test = base.extend<{ context: BrowserContext; whatsapp: Page; panel: Page }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    await context.route(/^https?:/, (route) =>
      route.request().url() === "https://web.whatsapp.com/"
        ? route.fulfill({ contentType: "text/html", body: FAKE_WHATSAPP })
        : route.abort()
    );
    await use(context);
    await context.close();
  },

  whatsapp: async ({ context }, use) => {
    const page = await context.newPage();
    await page.goto("https://web.whatsapp.com/");
    await use(page);
  },

  // Playwright can't open the real side panel, so its page runs in a tab that believes the
  // WhatsApp tab is the active one
  panel: async ({ context, whatsapp }, use) => {
    void whatsapp;
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const page = await context.newPage();
    await page.addInitScript(() => {
      const tabs = (globalThis as any).chrome.tabs;
      const query = tabs.query.bind(tabs);
      tabs.query = (q: any) => query(q.active ? { url: "https://web.whatsapp.com/*" } : q);
    });
    await page.goto(`chrome-extension://${new URL(worker.url()).host}/dashboard/index.html`);
    await use(page);
  },
});

export { expect };

export const sent = (whatsapp: Page): Promise<Sent[]> => whatsapp.evaluate(() => (window as any).fake.sent);
export const texts = (whatsapp: Page): Promise<string[]> => whatsapp.evaluate(() => (window as any).fake.texts);
export const messageBox = (whatsapp: Page) => whatsapp.getByRole("textbox", { name: "Type a message" });

// Fills the library through the real backup import. Earlier tags are newer, so they come first
export async function addStickers(panel: Page, tags: string[]): Promise<void> {
  const stickers = tags.map((tag, i) => ({
    tag,
    createdAt: 1000 - i,
    data: Buffer.from(webpBytes({ seed: i + 1 })).toString("base64"),
  }));
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  await panel.locator("input[type=file]").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ app: "sti-key", version: 1, stickers })),
  });
  await expect(panel.getByText(new RegExp(`^Imported ${tags.length} sticker`))).toBeVisible();
}

// A real, decodable image: opaque red
export function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([220, 30, 30]))]);
  const pixels = deflateSync(Buffer.concat(Array(height).fill(row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", pixels),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
