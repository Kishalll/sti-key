import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addSticker, allStickers, deleteSticker } from "../src/stickerDb";
import { pngBytes, webp, webpBytes } from "./fixtures";

type Listener = (msg: any, sender: unknown, respond: (r: any) => void) => boolean | undefined;

// Loads background.ts against a fake extension API. `firefox` swaps Chrome's side panel for the sidebar
async function loadBackground({ firefox = false } = {}) {
  let listener: Listener | undefined;
  const api = {
    runtime: {
      onMessage: { addListener: (fn: Listener) => (listener = fn) },
      sendMessage: vi.fn(() => Promise.resolve()),
    },
    tabs: { query: vi.fn(() => Promise.resolve([])), onUpdated: { addListener: vi.fn() } },
    action: { onClicked: { addListener: vi.fn() } },
    sidePanel: firefox
      ? undefined
      : { setPanelBehavior: vi.fn(() => Promise.resolve()), setOptions: vi.fn(() => Promise.resolve()) },
    sidebarAction: firefox ? { toggle: vi.fn() } : undefined,
  };
  (globalThis as any).chrome = api;
  vi.resetModules();
  await import("../src/background");
  const call = (msg: any) =>
    new Promise<any>((done) => {
      const keepOpen = listener!(msg, {}, done);
      if (!keepOpen) done(undefined);
    });
  return { api, call };
}

const dataUrl = (bytes: Uint8Array) => `data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
const bytesOf = (url: string) => Buffer.from(url.split(",")[1], "base64");

beforeEach(async () => {
  for (const s of await allStickers()) await deleteSticker(s.id);
});

describe("SEARCH_STICKERS", () => {
  it("returns matches in search order with their images as data URLs", async () => {
    const { call } = await loadBackground();
    await addSticker({ blob: webp({ seed: 1 }), tag: "scary_cat", isAnimated: false, createdAt: 2 });
    await addSticker({ blob: new Blob([webpBytes({ seed: 2 })]), tag: "cat", isAnimated: false, createdAt: 1 });

    const res = await call({ type: "SEARCH_STICKERS", query: "cat" });
    expect(res.success).toBe(true);
    expect(res.stickers.map((s: any) => s.tag)).toEqual(["cat", "scary_cat"]);
    expect(res.stickers[0].dataUrl.startsWith("data:image/webp;base64,")).toBe(true);
    expect(bytesOf(res.stickers[0].dataUrl)).toEqual(Buffer.from(webpBytes({ seed: 2 })));
  });

  it("caps the strip at 60 stickers", async () => {
    const { call } = await loadBackground();
    for (let i = 0; i < 65; i++) await addSticker({ blob: webp({ seed: i }), tag: `cat${i}`, isAnimated: false });
    expect((await call({ type: "SEARCH_STICKERS", query: "cat" })).stickers).toHaveLength(60);
  });
});

describe("GET_STICKER_DATA", () => {
  it("gives a sticker's bytes, or a clear error once it's gone", async () => {
    const { call } = await loadBackground();
    const s = await addSticker({ blob: new Blob([webpBytes({ seed: 9 })]), tag: "x", isAnimated: false });
    expect(bytesOf((await call({ type: "GET_STICKER_DATA", id: s.id })).dataUrl)).toEqual(Buffer.from(webpBytes({ seed: 9 })));

    await deleteSticker(s.id);
    expect(await call({ type: "GET_STICKER_DATA", id: s.id })).toEqual({
      success: false,
      error: "That sticker isn't in your library anymore.",
    });
  });
});

describe("SAVE_STICKER (\\save)", () => {
  it("stores the sticker, detects animation and tells the panel", async () => {
    const { api, call } = await loadBackground();
    const res = await call({ type: "SAVE_STICKER", dataUrl: dataUrl(webpBytes({ animated: true })), tag: "Party Cat" });

    expect(res).toEqual({ success: true, tag: "party_cat" });
    const [stored] = await allStickers();
    expect(stored.isAnimated).toBe(true);
    expect(api.runtime.sendMessage).toHaveBeenCalledWith({ type: "LIBRARY_CHANGED" });
  });

  it("names an untagged save untitledN", async () => {
    const { call } = await loadBackground();
    expect((await call({ type: "SAVE_STICKER", dataUrl: dataUrl(webpBytes()) })).tag).toBe("untitled1");
  });

  it("refuses files that aren't WebP", async () => {
    const { call } = await loadBackground();
    const res = await call({ type: "SAVE_STICKER", dataUrl: dataUrl(pngBytes()) });
    expect(res).toEqual({ success: false, error: "That sticker isn't a WebP file." });
    expect(await allStickers()).toHaveLength(0);
  });
});

describe("messages and panel setup", () => {
  it("leaves messages it doesn't handle alone", async () => {
    const { call } = await loadBackground();
    expect(await call({ type: "PANEL_SEND" })).toBeUndefined();
  });

  it("opens Chrome's side panel from the toolbar and keeps it off other tabs", async () => {
    const { api } = await loadBackground();
    expect(api.sidePanel!.setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true });
    expect(api.sidePanel!.setOptions).toHaveBeenCalledWith({ enabled: false });
  });

  it("toggles Firefox's sidebar from the toolbar", async () => {
    const { api } = await loadBackground({ firefox: true });
    const [[onClick]] = api.action.onClicked.addListener.mock.calls as any;
    onClick();
    expect(api.sidebarAction!.toggle).toHaveBeenCalled();
  });
});
