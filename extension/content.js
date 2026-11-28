(function () {
  const extensionApi = typeof chrome !== "undefined" ? chrome : browser;
  let activeCandidates = [];
  let selectedIndex = 0;
  let pickerElem = null;
  let activeQuery = "";
  let debounceTimer = null;
  let isPickerOpen = false;
  let lastInteractedDataId = null;
  let pendingConfirm = null;
  let pendingName = null;
  let statusTimer = null;

  const REPLY_PREVIEW_SELECTOR = "#main footer [data-testid='quoted-message']";
  const QUOTE_SELECTOR = "[data-testid='quoted-message']";

  function cleanInputText(str) {
    if (!str) return "";
    return str.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  }

  function extractJid(dataId) {
    if (!dataId) return null;
    const parts = dataId.split("_");
    for (const part of parts) {
      if (
        part.includes("@g.us") ||
        part.includes("@s.whatsapp.net") ||
        part.includes("@c.us") ||
        part.includes("@lid")
      ) {
        const clean = part.replace(/^_+|_+$/g, "");
        return clean.replace(/@c\.us$/i, "@s.whatsapp.net");
      }
    }
    return null;
  }

  // WhatsApp draws emoji as tiny gif images: put their characters back, drop media thumbnails.
  // In the reply bar the first line is the sender
  function readableText(el, skipFirstLine, firstLineOnly = false) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll("img").forEach((img) =>
      img.replaceWith(img.getAttribute("src")?.startsWith("data:image/gif") ? img.getAttribute("alt") || "" : "")
    );
    document.body.appendChild(clone).style.cssText = "position:fixed;left:-9999px;white-space:pre-wrap";
    const lines = (clone.innerText || "").split("\n").map((l) => l.trim()).filter(Boolean);
    clone.remove();
    if (firstLineOnly) return lines[0] || "";
    return (skipFirstLine ? lines.slice(1) : lines).join(" ");
  }

  function normalize(text) {
    return text.replace(/\s+/g, " ").trim().toLowerCase();
  }

  // What a message says itself, leaving out the message it quotes
  function ownText(msgEl) {
    const parts = [...msgEl.querySelectorAll("[data-testid='selectable-text']")].filter(
      (el) => !el.closest(QUOTE_SELECTOR)
    );
    return normalize(parts.map((el) => readableText(el, false)).join(" "));
  }

  // WhatsApp dropped the in/out classes, but our own bubbles still sit on the right half
  function isMine(msgEl) {
    const chat = document.querySelector("#main").getBoundingClientRect();
    const box = msgEl.querySelector("[data-testid='msg-container']").getBoundingClientRect();
    return box.left + box.width / 2 > chat.left + chat.width / 2;
  }

  function senderName(msgEl) {
    const pre = msgEl.querySelector("[data-pre-plain-text]")?.getAttribute("data-pre-plain-text") || "";
    const fromPre = pre.replace(/^\[[^\]]*\]\s*/, "").replace(/:\s*$/, "").trim();
    if (fromPre) return fromPre;
    const author = [...msgEl.querySelectorAll("[data-testid='author']")].find((a) => !a.closest(QUOTE_SELECTOR));
    return author ? readableText(author, false) : "";
  }

  // The reply bar has no message id, so match its sender and text against the messages on screen.
  // One match is the answer. Several (same text twice) need your last click to be one of them
  function findRepliedMessage(preview) {
    // First line is the sender ("You" for your own messages, which has no author element), the rest is the text
    const author = readableText(preview, false, true);
    const rawText = readableText(preview, true);
    const truncated = /(…|\.\.\.)$/.test(rawText);
    const text = normalize(rawText.replace(/(…|\.\.\.)$/, ""));
    const replyingToSelf = normalize(author) === "you";

    const messages = [...document.querySelectorAll("#main [data-id]")].filter(
      (el) => el.querySelector("[data-testid='msg-container']") && !el.closest("footer")
    );
    const sameSender = messages.filter((el) => {
      if (isMine(el) !== replyingToSelf) return false;
      if (replyingToSelf) return true;
      const name = senderName(el);
      return !name || normalize(name) === normalize(author);
    });

    const byText = sameSender.filter((el) => {
      const own = ownText(el);
      return own && (own === text || (truncated && own.startsWith(text)));
    });
    // Text-less messages (stickers, photos) only count when the reply bar shows media too
    const mediaPreview = Boolean(
      preview.querySelector("img:not([src^='data:image/gif']), video, [data-testid='sticker-container']")
    );
    const pool = byText.length ? byText : mediaPreview ? sameSender.filter((el) => !ownText(el)) : [];

    const chosen =
      pool.length === 1 ? pool[0] : pool.find((el) => el.getAttribute("data-id") === lastInteractedDataId);
    if (!chosen) return null;
    return {
      id: chosen.getAttribute("data-id"),
      fromMe: replyingToSelf,
      sender: replyingToSelf ? undefined : author,
      text: rawText,
    };
  }

  function getChatInput() {
    return (
      document.querySelector("#main footer div[contenteditable='true'][role='textbox']") ||
      document.querySelector("#main footer div[contenteditable='true']") ||
      document.querySelector("footer div[contenteditable='true']")
    );
  }

  function getActiveChatContext() {
    let chatJid = null;

    // 1. Collect message stanza IDs from active chat pane
    const recentStanzaIds = Array.from(document.querySelectorAll("#main [data-id]"))
      .slice(-25)
      .map((el) => el.getAttribute("data-id"))
      .filter(Boolean);

    // 2. Scan elements for direct JID string
    const messageContainers = document.querySelectorAll(
      "#main [data-id*='@'], [data-id*='@'], [data-jid*='@']"
    );
    for (let i = messageContainers.length - 1; i >= 0; i--) {
      const dataId = messageContainers[i].getAttribute("data-id") || messageContainers[i].getAttribute("data-jid");
      const jid = extractJid(dataId);
      if (jid) {
        chatJid = jid;
        break;
      }
    }

    // 3. Scan last user clicked message element
    if (!chatJid && lastInteractedDataId) {
      chatJid = extractJid(lastInteractedDataId);
    }

    // 4. Scan active conversation in sidebar
    if (!chatJid) {
      const activeChatItem = document.querySelector(
        "#pane-side [aria-selected='true'], div[role='row'][aria-selected='true'], [aria-selected='true']"
      );
      if (activeChatItem) {
        const dataId = activeChatItem.getAttribute("data-id") || activeChatItem.querySelector("[data-id]")?.getAttribute("data-id");
        if (dataId) {
          chatJid = extractJid(dataId);
        }
        if (!chatJid) {
          const sideImg = activeChatItem.querySelector("img[src*='u=']");
          if (sideImg) {
            const src = sideImg.getAttribute("src") || "";
            const uMatch = src.match(/u=([0-9\-_]+%40[a-zA-Z0-9\._-]+|[0-9\-_]+@[a-zA-Z0-9\._-]+)/);
            if (uMatch) {
              const rawJid = decodeURIComponent(uMatch[1]);
              chatJid = rawJid.replace(/@c\.us$/i, "@s.whatsapp.net");
            }
          }
        }
      }
    }

    // 5. Target active conversation header specifically inside #main
    const mainHeader = document.querySelector("#main header");
    let chatTitle = null;
    let isSelfChat = false;

    if (mainHeader) {
      const headerText = mainHeader.innerText || "";
      if (
        headerText.includes("Message yourself") ||
        headerText.includes("(You)") ||
        headerText.toLowerCase().includes("message yourself")
      ) {
        isSelfChat = true;
        chatTitle = "Message yourself";
      }

      if (!chatTitle) {
        // First line is the chat name, the next one is the member list or "online"
        chatTitle = headerText.split("\n").map((l) => l.trim()).find(Boolean) || null;
      }

      if (!chatJid) {
        const avatarImg = mainHeader.querySelector("img[src*='u=']");
        if (avatarImg) {
          const src = avatarImg.getAttribute("src") || "";
          const uMatch = src.match(/u=([0-9\-_]+%40[a-zA-Z0-9\._-]+|[0-9\-_]+@[a-zA-Z0-9\._-]+)/);
          if (uMatch) {
            const rawJid = decodeURIComponent(uMatch[1]);
            chatJid = rawJid.replace(/@c\.us$/i, "@s.whatsapp.net");
          }
        }
      }
    }

    // Quoted reply context: work out which message the reply bar is showing
    const replyPreview = document.querySelector(REPLY_PREVIEW_SELECTOR);
    const reply = replyPreview ? findRepliedMessage(replyPreview) : null;

    return {
      chatJid,
      chatTitle,
      isSelfChat,
      recentStanzaIds,
      quotedStanzaId: reply?.id,
      quotedFromMe: reply?.fromMe,
      quotedSender: reply?.sender,
      quotedText: reply?.text,
      replyUnclear: Boolean(replyPreview) && !reply,
      hasReplyPreview: Boolean(replyPreview),
    };
  }

  function positionAboveChatBar() {
    const footer = document.querySelector("#main footer") || document.querySelector("footer");
    if (!footer) return;
    const rect = footer.getBoundingClientRect();
    pickerElem.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    pickerElem.style.left = `${rect.left + 12}px`;
    pickerElem.style.maxWidth = `${rect.width - 24}px`;
  }

  const CHECK_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const CLOSE_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;

  // The reply can't be attached: ask before sending it as a plain sticker
  function showConfirm(payload) {
    if (!pickerElem) createPickerElement();
    pendingConfirm = payload;
    positionAboveChatBar();
    pickerElem.innerHTML = `
      <div class="stikey-confirm" role="alertdialog" aria-label="Reply can't be attached">
        <span class="stikey-confirm-text">Can't attach the reply. Send without it?</span>
        <button type="button" class="stikey-confirm-btn stikey-yes" aria-label="Send without reply" title="Send (Enter)">${CHECK_ICON}</button>
        <button type="button" class="stikey-confirm-btn stikey-no" aria-label="Don't send" title="Cancel (Esc)">${CLOSE_ICON}</button>
      </div>
    `;
    pickerElem.style.display = "block";
    pickerElem.querySelector(".stikey-yes").addEventListener("mousedown", (e) => {
      e.preventDefault();
      resolveConfirm(true);
    });
    pickerElem.querySelector(".stikey-no").addEventListener("mousedown", (e) => {
      e.preventDefault();
      resolveConfirm(false);
    });
  }

  function resolveConfirm(send) {
    const payload = pendingConfirm;
    pendingConfirm = null;
    hidePicker();
    if (!send || !payload) return;
    if (getActiveChatContext().chatTitle !== payload.chatTitle) {
      showStatus("You switched chats, so nothing was sent.", { error: true, hideAfter: 3000 });
      return;
    }
    dispatchSticker({ ...payload, allowUnquoted: true });
  }

  // Like WhatsApp's emoji bar: a click elsewhere or a chat switch closes the strip and any pending prompt
  function dismissPicker() {
    if (pendingName) return finishName("");
    if (pendingConfirm) pendingConfirm = null;
    else if (!isPickerOpen) return;
    hidePicker();
  }

  // \save typed in WhatsApp Web: the text is never sent, we ask the server to save the replied sticker
  const SAVE_COMMAND = /^\\save(?:\s+([a-zA-Z0-9_-]+))?$/i;

  function clearComposer() {
    const input = getChatInput();
    if (!input) return;
    input.focus();
    const range = document.createRange();
    range.selectNodeContents(input);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("delete", false, null);
  }

  function startSave(tag) {
    const ctx = getActiveChatContext();
    if (!ctx.hasReplyPreview) {
      showStatus("Reply to a sticker, then type \\save to keep it.", { error: true, hideAfter: 4000 });
      return;
    }
    if (ctx.replyUnclear) {
      showStatus("Can't tell which sticker you're replying to. Click it, then try again.", { error: true, hideAfter: 4000 });
      return;
    }
    clearComposer();
    if (tag) saveQuoted(ctx, tag);
    else showNamePrompt(ctx);
  }

  function saveQuoted(ctx, tag) {
    showStatus("Saving...");
    const payload = {
      type: "SAVE_QUOTED",
      quotedStanzaId: ctx.quotedStanzaId,
      tag: tag || undefined,
      chatJid: ctx.chatJid,
      chatTitle: ctx.chatTitle,
      isSelfChat: ctx.isSelfChat,
      recentStanzaIds: ctx.recentStanzaIds,
    };
    extensionApi.runtime.sendMessage(payload, (response) => {
      if (response?.success) {
        showStatus(`Saved as \\${response.data.sticker.tag}`, { hideAfter: 1800 });
        closeReplyPreviewIfOpen();
      } else {
        const reason = response?.data?.error || response?.error || "server not reachable";
        showStatus(`Couldn't save: ${reason}`, { error: true, hideAfter: 4000 });
      }
    });
  }

  function showNamePrompt(ctx) {
    if (!pickerElem) createPickerElement();
    clearTimeout(statusTimer);
    pendingName = ctx;
    positionAboveChatBar();
    pickerElem.innerHTML = `
      <div class="stikey-confirm stikey-name" role="dialog" aria-label="Name this sticker">
        <span class="stikey-confirm-text">Name this sticker</span>
        <label class="stikey-name-field">
          <span aria-hidden="true">\\</span>
          <input type="text" maxlength="32" spellcheck="false" placeholder="untitled" aria-label="Sticker tag" />
        </label>
        <button type="button" class="stikey-confirm-btn stikey-yes" aria-label="Save" title="Save (Enter)">${CHECK_ICON}</button>
        <button type="button" class="stikey-confirm-btn stikey-no" aria-label="Save as untitled" title="Skip naming (Esc)">${CLOSE_ICON}</button>
      </div>
    `;
    pickerElem.style.display = "block";
    const input = pickerElem.querySelector("input");
    input.focus();
    // Keep WhatsApp's own shortcuts from reacting to typing in our field
    input.addEventListener("keydown", (e) => e.stopPropagation());
    input.addEventListener("input", () => {
      input.value = input.value.replace(/[^a-zA-Z0-9_-]/g, "");
    });
    pickerElem.querySelector(".stikey-yes").addEventListener("mousedown", (e) => {
      e.preventDefault();
      finishName(input.value);
    });
    pickerElem.querySelector(".stikey-no").addEventListener("mousedown", (e) => {
      e.preventDefault();
      finishName("");
    });
  }

  // An empty name (or skipping) saves as the next untitledN
  function finishName(name) {
    const ctx = pendingName;
    pendingName = null;
    hidePicker();
    if (ctx) saveQuoted(ctx, name.trim());
  }

  // WhatsApp Web shows our sticker a few seconds after the server sends it, so say what's going on
  function showStatus(text, { error = false, hideAfter = 0 } = {}) {
    if (!pickerElem) createPickerElement();
    clearTimeout(statusTimer);
    positionAboveChatBar();
    pickerElem.innerHTML = `<div class="stikey-status${error ? " stikey-error" : ""}" role="status"></div>`;
    pickerElem.firstElementChild.textContent = text;
    pickerElem.style.display = "block";
    if (hideAfter) statusTimer = setTimeout(hidePicker, hideAfter);
  }

  function dispatchSticker(payload) {
    showStatus("Sending...");
    extensionApi.runtime.sendMessage({ type: "SEND_STICKER_DIRECT", ...payload }, (response) => {
      console.log("[Sti-Key] Direct dispatch response:", response);
      if (response?.data?.needsConfirm) {
        clearTimeout(statusTimer);
        showConfirm(payload);
      } else if (response?.success) {
        showStatus("Sent", { hideAfter: 1200 });
        // Close WhatsApp's reply bar only once the sticker went out, so a cancel keeps it
        if (payload.quotedStanzaId) closeReplyPreviewIfOpen();
      } else {
        const reason = response?.data?.error || response?.error || "server not reachable";
        showStatus(`Couldn't send: ${reason}`, { error: true, hideAfter: 4000 });
      }
    });
  }

  function createPickerElement() {
    if (pickerElem) return pickerElem;

    pickerElem = document.createElement("div");
    pickerElem.id = "stikey-floating-picker";
    pickerElem.style.display = "none";
    document.body.appendChild(pickerElem);
    return pickerElem;
  }

  function renderPicker() {
    if (!pickerElem) createPickerElement();
    clearTimeout(statusTimer);
    if (activeCandidates.length === 0) {
      hidePicker();
      return;
    }

    positionAboveChatBar();

    const chosen = activeCandidates[selectedIndex];
    const count = activeCandidates.length;
    pickerElem.innerHTML = `
      <div class="stikey-strip">
        ${activeCandidates
          .map(
            (stk, idx) => `
          <button type="button" class="stikey-item ${idx === selectedIndex ? "stikey-selected" : ""}" data-index="${idx}" aria-label="\\${stk.tag}">
            <img src="${stk.dataUrl || stk.file_path}" alt="" class="stikey-img" />
          </button>
        `
          )
          .join("")}
      </div>
      <div class="stikey-meta">
        <span class="stikey-tag">\\${chosen.tag}${count > 1 ? `<span class="stikey-count">${selectedIndex + 1}/${count}</span>` : ""}</span>
        <span class="stikey-hint">Enter to send, Esc to close</span>
      </div>
    `;

    pickerElem.style.display = "block";
    isPickerOpen = true;
    pickerElem.querySelector(".stikey-selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });

    const cards = pickerElem.querySelectorAll(".stikey-item");
    cards.forEach((card) => {
      const idx = parseInt(card.getAttribute("data-index") || "0", 10);
      card.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        commitSelection(idx);
      });
      card.addEventListener("mouseenter", () => highlight(idx));
    });
    pickerElem.querySelector(".stikey-strip").addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        e.preventDefault();
        e.currentTarget.scrollLeft += e.deltaY;
      },
      { passive: false }
    );
  }

  // Move the selection without re-rendering, so hovering doesn't jump the strip around
  function highlight(idx) {
    if (idx === selectedIndex) return;
    selectedIndex = idx;
    pickerElem.querySelectorAll(".stikey-item").forEach((card, i) => {
      card.classList.toggle("stikey-selected", i === idx);
    });
    const chosen = activeCandidates[idx];
    const tag = pickerElem.querySelector(".stikey-tag");
    if (tag && chosen) {
      const count = activeCandidates.length;
      tag.innerHTML = `\\${chosen.tag}${count > 1 ? `<span class="stikey-count">${idx + 1}/${count}</span>` : ""}`;
    }
  }

  function hidePicker() {
    if (pickerElem) {
      pickerElem.style.display = "none";
    }
    isPickerOpen = false;
    activeCandidates = [];
    selectedIndex = 0;
    activeQuery = "";
  }

  // Only "\\tag" goes, whatever else you typed stays in the box
  function removeTagFromInput(query) {
    const input = getChatInput();
    const sel = window.getSelection();
    if (!input || !sel?.rangeCount) return;
    input.focus();
    for (let i = 0; i < query.length + 1; i++) sel.modify("extend", "backward", "character");
    if (sel.toString() === `\\${query}`) document.execCommand("delete", false, null);
    else sel.collapseToEnd();
  }

  function textBeforeCaret(input) {
    const sel = window.getSelection();
    if (!sel?.rangeCount || !input.contains(sel.focusNode)) return null;
    const range = document.createRange();
    range.selectNodeContents(input);
    range.setEnd(sel.focusNode, sel.focusOffset);
    return range.toString();
  }

  function closeReplyPreviewIfOpen() {
    document.querySelector("#main footer button[aria-label='Cancel']")?.click();
  }

  function searchStickers(query) {
    return new Promise((resolve) => {
      extensionApi.runtime.sendMessage(
        { type: "SEARCH_STICKERS", query },
        (response) => {
          if (response && response.success) {
            resolve(response.stickers || []);
          } else {
            resolve([]);
          }
        }
      );
    });
  }

  function showPickerError(message) {
    const hint = pickerElem?.querySelector(".stikey-hint");
    if (hint) {
      hint.textContent = message;
      hint.classList.add("stikey-error");
    } else {
      showStatus(message, { error: true, hideAfter: 4000 });
    }
  }

  // Shared by the tag picker and the side panel, so both follow the same strict rules
  function sendSticker(stickerId) {
    const ctx = getActiveChatContext();
    console.log("[Sti-Key] Sending sticker:", { stickerId, ctx });

    if (!document.querySelector("#main")) return { ok: false, error: "Open a chat in WhatsApp Web first." };
    if (ctx.replyUnclear) {
      return { ok: false, error: "Can't tell which message you're replying to. Click it, then try again." };
    }

    dispatchSticker({
      stickerId,
      chatJid: ctx.chatJid,
      chatTitle: ctx.chatTitle,
      isSelfChat: ctx.isSelfChat,
      recentStanzaIds: ctx.recentStanzaIds,
      quotedStanzaId: ctx.quotedStanzaId,
      quotedFromMe: ctx.quotedFromMe,
      quotedSender: ctx.quotedSender,
      quotedText: ctx.quotedText,
    });
    return { ok: true };
  }

  function commitSelection(idx) {
    const chosen = activeCandidates[idx];
    if (!chosen) {
      hidePicker();
      return;
    }
    const query = activeQuery;
    const result = sendSticker(chosen.id);
    if (!result.ok) {
      showPickerError(result.error);
      return;
    }
    removeTagFromInput(query);
  }

  // Track user clicks on message elements to capture quoted reply and chat context
  document.addEventListener(
    "mousedown",
    (e) => {
      const msgElem = e.target.closest("#main [data-id], [data-id]");
      if (msgElem) {
        lastInteractedDataId = msgElem.getAttribute("data-id");
      }
    },
    true
  );

  // Live input monitoring for as-you-type autocomplete
  document.addEventListener(
    "input",
    (e) => {
      if (!e.isTrusted) return;

      const target = e.target;
      if (!target || !(target.isContentEditable || target.getAttribute("contenteditable") === "true")) {
        return;
      }

      if (pendingConfirm) {
        pendingConfirm = null;
        hidePicker();
      }

      const before = textBeforeCaret(target);
      const match = before === null ? null : cleanInputText(before).match(/(?:^|\s)\\([a-zA-Z0-9_-]{1,32})$/);

      if (match && match[1].toLowerCase() !== "save") {
        const query = match[1];
        activeQuery = query;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(async () => {
          const results = await searchStickers(query);
          activeCandidates = results;
          selectedIndex = 0;
          if (activeCandidates.length > 0) {
            renderPicker();
          } else {
            hidePicker();
          }
        }, 40);
      } else {
        hidePicker();
      }
    },
    true
  );

  document.addEventListener(
    "mousedown",
    (e) => {
      if (pickerElem && !pickerElem.contains(e.target)) dismissPicker();
    },
    true
  );

  // Keyboard chat switches move focus to a new message box
  document.addEventListener(
    "focusout",
    (e) => {
      if (e.target.closest?.("#main footer") && !pendingConfirm) dismissPicker();
    },
    true
  );

  // Side panel clicks land here and go through the same path as a typed .tag
  extensionApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type !== "PANEL_SEND") return;
    const result = sendSticker(message.stickerId);
    if (!result.ok) showStatus(result.error, { error: true, hideAfter: 4000 });
    sendResponse(result);
  });

  // Pre-send capture-phase keyboard interception
  window.addEventListener(
    "keydown",
    (e) => {
      if (pendingName && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        finishName(e.key === "Enter" ? pickerElem.querySelector("input")?.value || "" : "");
        return;
      }

      if (e.key === "Enter" && !e.shiftKey && e.target.closest?.("#main footer")) {
        const typed = cleanInputText(getChatInput()?.innerText || "");
        const save = typed.match(SAVE_COMMAND);
        if (save) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          hidePicker();
          startSave(save[1]);
          return;
        }
      }

      if (pendingConfirm && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        resolveConfirm(e.key === "Enter");
        return;
      }

      if (!isPickerOpen || activeCandidates.length === 0) return;

      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        selectedIndex = (selectedIndex + 1) % activeCandidates.length;
        renderPicker();
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        selectedIndex = (selectedIndex - 1 + activeCandidates.length) % activeCandidates.length;
        renderPicker();
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        hidePicker();
        return;
      }

      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        commitSelection(selectedIndex);
        return;
      }
    },
    true
  );

  // Tell the side panel which theme WhatsApp is in, it follows unless you pick one there
  function reportTheme() {
    const waTheme = document.body.classList.contains("dark") ? "dark" : "light";
    extensionApi.storage.local.set({ waTheme });
  }
  reportTheme();
  new MutationObserver(reportTheme).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  console.log("[Sti-Key] WhatsApp Web Live Autocomplete Extension initialized.");
})();
