const SERVER_URL = "http://localhost:3001";

function bufferToBase64(buffer) {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

const extensionApi = typeof chrome !== "undefined" ? chrome : browser;

extensionApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "SEARCH_STICKERS") {
    (async () => {
      try {
        const query = message.query || "";
        const res = await fetch(`${SERVER_URL}/api/stickers?search=${encodeURIComponent(query)}`);
        const data = await res.json();
        const stickers = data.stickers || [];

        // Convert each sticker webp to Base64 data URL to bypass WhatsApp Web img-src CSP
        const stickersWithDataUrls = await Promise.all(
          stickers.map(async (stk) => {
            try {
              const imgRes = await fetch(`${SERVER_URL}/stickers/${stk.file_path}`);
              const buffer = await imgRes.arrayBuffer();
              const base64 = bufferToBase64(buffer);
              return {
                ...stk,
                dataUrl: `data:image/webp;base64,${base64}`,
              };
            } catch (imgErr) {
              console.error("[Sti-Key Background] Failed to load image:", stk.file_path, imgErr);
              return stk;
            }
          })
        );

        sendResponse({ success: true, stickers: stickersWithDataUrls });
      } catch (err) {
        console.error("[Sti-Key Background] Search failed:", err);
        sendResponse({ success: false, stickers: [], error: String(err) });
      }
    })();
    return true; // Keep message channel open for async response
  }

  if (message.type === "SAVE_QUOTED") {
    (async () => {
      try {
        const { type, ...body } = message;
        const res = await fetch(`${SERVER_URL}/api/whatsapp/save-quoted`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        sendResponse({ success: res.ok, data });
      } catch (err) {
        sendResponse({ success: false, error: String(err) });
      }
    })();
    return true;
  }

  if (message.type === "SEND_STICKER_DIRECT") {
    (async () => {
      try {
        const { stickerId, chatJid, chatTitle, isSelfChat, recentStanzaIds, quotedStanzaId, quotedParticipant, quotedFromMe, quotedText, quotedSender, allowUnquoted } = message;

        console.log("[Sti-Key Background] Attempting direct sticker dispatch:", {
          stickerId,
          chatJid,
          chatTitle,
          isSelfChat,
          recentStanzaIdsCount: recentStanzaIds?.length || 0,
          quotedStanzaId,
        });

        const res = await fetch(`${SERVER_URL}/api/whatsapp/send-direct`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stickerId,
            chatJid,
            chatTitle,
            isSelfChat,
            recentStanzaIds,
            quotedStanzaId,
            quotedParticipant,
            quotedFromMe,
            quotedText,
            quotedSender,
            allowUnquoted,
          }),
        });

        let data = {};
        try {
          data = await res.json();
        } catch {
          data = {};
        }

        console.log("[Sti-Key Background] Direct dispatch result:", { status: res.status, ok: res.ok, data });
        sendResponse({ success: res.ok, status: res.status, data });
      } catch (err) {
        console.error("[Sti-Key Background] Send direct error:", err);
        sendResponse({ success: false, error: String(err) });
      }
    })();
    return true;
  }
});

// Toolbar icon opens the dashboard: Chrome side panel, Firefox sidebar
const WHATSAPP = "https://web.whatsapp.com/";

if (extensionApi.sidePanel) {
  extensionApi.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

  // Chrome can scope the panel to a tab: only WhatsApp tabs get it, so switching away hides it
  const scopePanel = (tabId, url) =>
    extensionApi.sidePanel
      .setOptions({ tabId, path: "dashboard/index.html", enabled: Boolean(url?.startsWith(WHATSAPP)) })
      .catch(console.error);

  extensionApi.sidePanel.setOptions({ enabled: false }).catch(console.error);
  extensionApi.tabs.query({ url: `${WHATSAPP}*` }).then((tabs) => tabs.forEach((t) => scopePanel(t.id, t.url)));
  extensionApi.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (info.url || info.status === "loading") scopePanel(tabId, tab.url);
  });
} else if (extensionApi.sidebarAction) {
  // Firefox's sidebar is per window and can't be closed without a click, the panel itself
  // shows a "go to WhatsApp" page on other tabs instead
  extensionApi.action.onClicked.addListener(() => extensionApi.sidebarAction.toggle());
}
