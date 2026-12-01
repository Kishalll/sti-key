// The panel can't see WhatsApp, so it asks the content script in this window's WhatsApp tab
const ext = (globalThis as any).browser ?? (globalThis as any).chrome;

async function askWhatsApp<T = unknown>(message: object): Promise<T> {
  if (!ext?.tabs) throw new Error("Only works from the extension's side panel.");
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith("https://web.whatsapp.com")) {
    throw new Error("Open WhatsApp Web in this window first.");
  }
  let result: { ok: boolean; error?: string; data?: T } | undefined;
  try {
    result = await ext.tabs.sendMessage(tab.id, message);
  } catch {
    throw new Error("Reload the WhatsApp tab so the extension can reach it.");
  }
  if (!result?.ok) throw new Error(result?.error || "WhatsApp tab didn't answer.");
  return result.data as T;
}

// Only id and tag travel: content.js asks the background for the bytes
export async function sendToOpenChat(sticker: { id: string; tag: string }): Promise<void> {
  await askWhatsApp({ type: "PANEL_SEND", sticker: { id: sticker.id, tag: sticker.tag } });
}

export type StickerSource = "favourites" | "recent" | "chat";

export function stickerSourceCounts(): Promise<Record<StickerSource, number>> {
  return askWhatsApp({ type: "PANEL_EXPORT", op: "sticker-sources" });
}

export function listWhatsAppStickers(source: StickerSource): Promise<{ hashes: string[]; missing: number }> {
  return askWhatsApp({ type: "PANEL_EXPORT", op: "list-stickers", args: { source } });
}

export async function downloadWhatsAppSticker(hash: string): Promise<Blob> {
  const { dataUrl } = await askWhatsApp<{ dataUrl: string }>({ type: "PANEL_EXPORT", op: "export-sticker", args: { hash } });
  return (await fetch(dataUrl)).blob();
}
