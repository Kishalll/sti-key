// The panel can't see WhatsApp, so it asks the content script in this window's WhatsApp tab to send
const ext = (globalThis as any).browser ?? (globalThis as any).chrome;

// Only id and tag travel: content.js asks the background for the bytes
export async function sendToOpenChat(sticker: { id: string; tag: string }): Promise<void> {
  if (!ext?.tabs) throw new Error("Only works from the extension's side panel.");
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url?.startsWith("https://web.whatsapp.com")) {
    throw new Error("Open WhatsApp Web in this window first.");
  }
  let result: { ok: boolean; error?: string } | undefined;
  try {
    result = await ext.tabs.sendMessage(tab.id, { type: "PANEL_SEND", sticker: { id: sticker.id, tag: sticker.tag } });
  } catch {
    throw new Error("Reload the WhatsApp tab so the extension can reach it.");
  }
  if (!result?.ok) throw new Error(result?.error || "WhatsApp tab didn't answer.");
}
