// Extension background script: answers content.js (search, sticker bytes, \save) from the
// IndexedDB library, and limits the panel to WhatsApp Web tabs.
import { addSticker, getSticker, isAnimatedWebp, isWebp, searchStickers } from "./stickerDb";

const ext = (globalThis as any).browser ?? (globalThis as any).chrome;
const WHATSAPP = "https://web.whatsapp.com/";

// Runtime messages are JSON, so sticker bytes travel as data URLs
async function toDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/webp;base64,${btoa(binary)}`;
}

const handlers: Record<string, (msg: any) => Promise<unknown>> = {
  // WhatsApp's page CSP blocks extension image URLs, so the picker gets data URLs
  async SEARCH_STICKERS(msg) {
    const found = (await searchStickers(msg.query || "")).slice(0, 60);
    return {
      stickers: await Promise.all(found.map(async (s) => ({ id: s.id, tag: s.tag, dataUrl: await toDataUrl(s.blob) }))),
    };
  },

  async GET_STICKER_DATA(msg) {
    const sticker = await getSticker(msg.id);
    if (!sticker) throw new Error("That sticker isn't in your library anymore.");
    return { dataUrl: await toDataUrl(sticker.blob) };
  },

  // \save: content.js got the sticker from WhatsApp, we store it
  async SAVE_STICKER(msg) {
    const blob = await (await fetch(msg.dataUrl)).blob();
    if (!(await isWebp(blob))) throw new Error("That sticker isn't a WebP file.");
    const sticker = await addSticker({ blob, tag: msg.tag, isAnimated: await isAnimatedWebp(blob) });
    ext.runtime.sendMessage({ type: "LIBRARY_CHANGED" }).catch(() => {});
    return { tag: sticker.tag };
  },
};

ext.runtime.onMessage.addListener((message: any, _sender: unknown, sendResponse: (r: unknown) => void) => {
  const handler = handlers[message?.type];
  if (!handler) return;
  handler(message)
    .then((data) => sendResponse({ success: true, ...(data as object) }))
    .catch((err: Error) => sendResponse({ success: false, error: err.message }));
  return true;
});

// Toolbar icon opens the dashboard: Chrome side panel, Firefox sidebar
if (ext.sidePanel) {
  ext.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

  // Chrome can scope the panel to a tab: only WhatsApp tabs get it, so switching away hides it
  const scopePanel = (tabId: number, url?: string) =>
    ext.sidePanel
      .setOptions({ tabId, path: "dashboard/index.html", enabled: Boolean(url?.startsWith(WHATSAPP)) })
      .catch(console.error);

  ext.sidePanel.setOptions({ enabled: false }).catch(console.error);
  ext.tabs.query({ url: `${WHATSAPP}*` }).then((tabs: any[]) => tabs.forEach((t) => scopePanel(t.id, t.url)));
  ext.tabs.onUpdated.addListener((tabId: number, info: any, tab: any) => {
    if (info.url || info.status === "loading") scopePanel(tabId, tab.url);
  });
} else if (ext.sidebarAction) {
  // Firefox's sidebar is per window and can't be closed without a click, the panel itself
  // shows a "go to WhatsApp" page on other tabs instead
  ext.action.onClicked.addListener(() => ext.sidebarAction.toggle());
}
