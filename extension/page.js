// Runs inside WhatsApp Web's own page (content script world "MAIN"), so it can use WhatsApp's
// modules directly: the open chat, the message you're replying to, and its sticker sender.
// content.js talks to it with window messages tagged "stikey" / "stikey-page".
(() => {
  // Reloading the extension without reloading WhatsApp leaves older copies of this script in the
  // page. Each copy would answer and send again, so the newest one switches the older ones off
  window.dispatchEvent(new Event("stikey-page-dispose"));
  const lifetime = new AbortController();
  window.addEventListener("stikey-page-dispose", () => lifetime.abort(), { once: true, signal: lifetime.signal });
  const handled = new Set();

  const FAILURES = {
    ERROR_EXPIRED: "WhatsApp says the upload expired. Try again.",
    ERROR_CANCELLED: "WhatsApp cancelled the send.",
    ERROR_UNKNOWN: "WhatsApp couldn't send it.",
    ERROR_NETWORK: "WhatsApp lost the connection while sending.",
    ERROR_UPLOAD: "WhatsApp couldn't upload the sticker.",
    ERROR_RATE_LIMIT: "WhatsApp is limiting sends right now. Wait a moment.",
  };

  function need(name) {
    try {
      return window.require(name);
    } catch {
      throw new Error("WhatsApp Web changed, Sti-Key needs an update.");
    }
  }

  function activeChat() {
    return need("WAWebCollections").Chat.getModelsArray().find((c) => c.active) || null;
  }

  function context() {
    const chat = activeChat();
    if (!chat) return { chatId: null };
    const q = chat.composeQuotedMsg;
    return {
      chatId: chat.id._serialized,
      // Message keys have no _serialized like chat ids do, String() gives "fromMe_chat_id_..."
      quoted: q ? { id: String(q.id), keyId: q.id.id, type: q.type } : null,
    };
  }

  // Sends only if the chat and the reply are still the ones content.js saw a moment ago
  async function send({ bytes, chatId, quotedId }) {
    const chat = activeChat();
    if (!chat || chat.id._serialized !== chatId) throw new Error("You switched chats, so nothing was sent.");
    const quoted = chat.composeQuotedMsg || null;
    if ((quoted ? String(quoted.id) : null) !== (quotedId || null)) {
      throw new Error("The reply changed, so nothing was sent. Try again.");
    }

    const OpaqueData = need("WAWebMediaOpaqueData");
    const blob = new Blob([bytes], { type: "image/webp" });
    const opaque = await (OpaqueData.default || OpaqueData).createFromData(blob, "image/webp");
    const prep = need("WAWebPrepRawMedia").prepRawMedia(opaque, { asSticker: true });
    await prep.waitForPrep();
    // WhatsApp retries the upload itself and resolves once it knows the outcome
    const result = await prep.sendToChat({ chat, options: quoted ? { quotedMsg: quoted } : {} });
    const status = result?.messageSendResult;
    if (status !== need("WAWebSendMsgResultAction").SendMsgResult.OK) {
      throw new Error(FAILURES[status] || `WhatsApp couldn't send it (${status || "no result"}).`);
    }
  }

  // \save: the sticker you're replying to, straight from WhatsApp's own media download
  // WhatsApp's own media download, for anything that carries a sticker's media fields
  function downloadSticker(media) {
    // It expects a performance logger, this one ignores every call
    const noop = new Proxy(function () {}, { get: () => noop, apply: () => noop });
    return need("WAWebDownloadManager").downloadManager.downloadAndMaybeDecrypt({
      directPath: media.directPath,
      encFilehash: media.encFilehash,
      filehash: media.filehash,
      mediaKey: media.mediaKey,
      mediaKeyTimestamp: media.mediaKeyTimestamp,
      type: "sticker",
      mimetype: media.mimetype || "image/webp",
      signal: new AbortController().signal,
      downloadQpl: noop,
    });
  }

  async function downloadQuoted({ quotedId }) {
    const quoted = activeChat()?.composeQuotedMsg;
    if (!quoted || String(quoted.id) !== quotedId) throw new Error("The reply changed. Try again.");
    if (quoted.type !== "sticker") throw new Error("That's not a sticker. Reply to a sticker to save it.");
    return { bytes: await downloadSticker(quoted) };
  }

  // Export: favourites, recent stickers, or the open chat's stickers. Their media fields stay
  // here, content.js only gets file hashes to ask for one download at a time
  const exportable = new Map();

  function stickerSources() {
    const C = need("WAWebCollections");
    const chat = activeChat();
    // Count distinct sticker files, not messages: the same sticker sent twice is one sticker
    const distinct = (items) => new Set(items.map((x) => x?.filehash).filter(Boolean)).size;
    return {
      favourites: distinct(C.FavoriteSticker.getModelsArray().map((f) => f.sticker)),
      recent: distinct(C.RecentStickerMD.getModelsArray().map((r) => r.sticker)),
      chat: chat ? distinct(chat.msgs.getModelsArray().filter((m) => m.type === "sticker")) : 0,
    };
  }

  function listStickers({ source }) {
    const C = need("WAWebCollections");
    // Recent entries carry no download path, the same file is found among favourites or messages
    const located = new Map();
    for (const f of C.FavoriteSticker.getModelsArray()) if (f.sticker?.directPath) located.set(f.sticker.filehash, f.sticker);
    for (const m of C.Msg.getModelsArray()) if (m.type === "sticker" && m.directPath) located.set(m.filehash, m);

    let items;
    if (source === "favourites") items = C.FavoriteSticker.getModelsArray().map((f) => f.sticker);
    else if (source === "recent") items = C.RecentStickerMD.getModelsArray().map((r) => r.sticker);
    else if (source === "chat") items = (activeChat()?.msgs.getModelsArray() ?? []).filter((m) => m.type === "sticker");
    else throw new Error(`Unknown sticker source: ${source}`);

    const hashes = [];
    let missing = 0;
    for (const item of items) {
      const media = item?.directPath ? item : located.get(item?.filehash);
      if (!media) {
        missing++;
        continue;
      }
      hashes.push(media.filehash);
      exportable.set(media.filehash, media);
    }
    return { hashes: [...new Set(hashes)], missing };
  }

  async function exportSticker({ hash }) {
    const media = exportable.get(hash);
    if (!media) throw new Error("That sticker isn't available anymore.");
    return { bytes: await downloadSticker(media) };
  }

  window.addEventListener("message", async (e) => {
    if (e.source !== window || e.data?.source !== "stikey") return;
    const { id, op, args } = e.data;
    if (handled.has(id)) return;
    handled.add(id);
    const reply = (payload) => window.postMessage({ source: "stikey-page", id, ...payload }, "*");
    try {
      if (typeof window.require !== "function") throw new Error("WhatsApp Web is still loading.");
      let data;
      if (op === "context") data = context();
      else if (op === "send") data = await send(args);
      else if (op === "download-quoted") data = await downloadQuoted(args);
      else if (op === "sticker-sources") data = stickerSources();
      else if (op === "list-stickers") data = listStickers(args);
      else if (op === "export-sticker") data = await exportSticker(args);
      else throw new Error(`Unknown request: ${op}`);
      reply({ ok: true, data });
    } catch (err) {
      reply({ ok: false, error: err?.message || String(err) });
    }
  }, { signal: lifetime.signal });
})();
