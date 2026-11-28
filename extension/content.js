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
  let statusTimer = null;

  const REPLY_PREVIEW_SELECTOR =
    "#main footer [data-testid='quoted-message'], #main footer div[role='region'], #main footer [data-testid='reply-preview'], footer [data-testid='quoted-message']";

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
        const titleEl = mainHeader.querySelector("span[title]");
        chatTitle = titleEl?.getAttribute("title") || titleEl?.textContent?.trim() || null;
      }

      if (!chatTitle) {
        const spans = Array.from(mainHeader.querySelectorAll("span[dir='auto']"));
        for (const span of spans) {
          const t = span.textContent?.trim();
          if (
            t &&
            t.length > 0 &&
            !/^(online|typing\.\.\.|click here|last seen)/i.test(t)
          ) {
            chatTitle = t;
            break;
          }
        }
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

      if (!chatJid && chatTitle && /^\+?[0-9\s-]+$/.test(chatTitle)) {
        const cleanPhone = chatTitle.replace(/[^0-9]/g, "");
        if (cleanPhone.length >= 7) {
          chatJid = `${cleanPhone}@s.whatsapp.net`;
        }
      }
    }

    // Quoted reply context
    const replyPreview = document.querySelector(REPLY_PREVIEW_SELECTOR);

    let quotedStanzaId = undefined;
    let quotedParticipant = undefined;
    let quotedFromMe = undefined;
    let quotedText = undefined;

    if (replyPreview && lastInteractedDataId) {
      const parts = lastInteractedDataId.split("_");
      if (parts.length >= 3) {
        // Older WhatsApp Web format: fromMe_chatJid_msgId[_participant]
        quotedFromMe = parts[0] === "true";
        quotedStanzaId = parts[2];
        if (parts.length > 3) {
          quotedParticipant = parts[3];
        }
      } else {
        quotedStanzaId = lastInteractedDataId;
        const msgEl = document.querySelector(`#main [data-id="${CSS.escape(lastInteractedDataId)}"]`);
        quotedFromMe = Boolean(msgEl?.closest(".message-out") || msgEl?.querySelector(".message-out"));
      }
      // shortcut: preview's first line is the sender name, the rest is the quoted text
      const lines = (replyPreview.innerText || "").split("\n").map((l) => l.trim()).filter(Boolean);
      quotedText = (lines.length > 1 ? lines.slice(1) : lines).join(" ");
    }

    return {
      chatJid,
      chatTitle,
      isSelfChat,
      recentStanzaIds,
      quotedStanzaId,
      quotedParticipant,
      quotedFromMe,
      quotedText,
      hasReplyPreview: Boolean(replyPreview),
    };
  }

  // Match WhatsApp's own surface: use its background and pick light or dark from it
  function applyWhatsAppTheme(el) {
    for (; el; el = el.parentElement) {
      const color = getComputedStyle(el).backgroundColor;
      const rgb = color.match(/[\d.]+/g)?.map(Number);
      if (!rgb || (rgb.length === 4 && rgb[3] === 0)) continue;
      const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
      pickerElem.dataset.theme = luminance < 0.5 ? "dark" : "light";
      pickerElem.style.setProperty("--sk-bg", color);
      return;
    }
  }

  function positionAboveChatBar() {
    const footer = document.querySelector("#main footer") || document.querySelector("footer");
    if (!footer) return;
    const rect = footer.getBoundingClientRect();
    pickerElem.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    pickerElem.style.left = `${rect.left + 12}px`;
    pickerElem.style.maxWidth = `${rect.width - 24}px`;
    applyWhatsAppTheme(footer);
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
    if (send && payload) dispatchSticker({ ...payload, allowUnquoted: true });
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
          <button type="button" class="stikey-item ${idx === selectedIndex ? "stikey-selected" : ""}" data-index="${idx}" aria-label=".${stk.tag}">
            <img src="${stk.dataUrl || stk.file_path}" alt="" class="stikey-img" />
          </button>
        `
          )
          .join("")}
      </div>
      <div class="stikey-meta">
        <span class="stikey-tag">.${chosen.tag}${count > 1 ? `<span class="stikey-count">${selectedIndex + 1}/${count}</span>` : ""}</span>
        <span class="stikey-hint">Enter to send, Esc to close</span>
      </div>
    `;

    pickerElem.style.display = "block";
    isPickerOpen = true;
    pickerElem.querySelector(".stikey-selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });

    const cards = pickerElem.querySelectorAll(".stikey-item");
    cards.forEach((card) => {
      card.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const idx = parseInt(card.getAttribute("data-index") || "0", 10);
        commitSelection(idx);
      });
    });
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

  function clearWhatsAppInput(inputEl) {
    if (!inputEl) return;
    inputEl.focus();

    try {
      const range = document.createRange();
      range.selectNodeContents(inputEl);
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      document.execCommand("delete", false, null);
    } catch {
      inputEl.textContent = "";
    }

    const remaining = cleanInputText(inputEl.innerText || inputEl.textContent || "");
    if (remaining.length > 0) {
      inputEl.textContent = "";
      inputEl.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "deleteContentBackward",
        })
      );
    }
  }

  function closeReplyPreviewIfOpen() {
    const preview = document.querySelector(REPLY_PREVIEW_SELECTOR);
    if (!preview) return;

    // The X sits next to the quoted text, so search a few levels up from it, but never the whole footer
    const footer = preview.closest("footer");
    const xSelector =
      "[data-icon*='x'], [data-icon*='close'], [data-icon*='cancel'], [aria-label*='ancel'], [aria-label*='lose'], [data-testid='cancel-reply']";
    let scope = preview;
    for (let i = 0; i < 4 && scope && scope !== footer; i++, scope = scope.parentElement) {
      const x = scope.querySelector(xSelector);
      if (x) {
        (x.closest("button, [role='button']") || x).click();
        return;
      }
    }

    // Fallback: Escape in the message box is WhatsApp's own "cancel reply" shortcut
    const input = getChatInput();
    if (input) {
      input.focus();
      for (const type of ["keydown", "keyup"]) {
        input.dispatchEvent(new KeyboardEvent(type, { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
      }
    }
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

  async function commitSelection(idx) {
    const chosen = activeCandidates[idx];
    if (!chosen) {
      hidePicker();
      return;
    }

    const inputEl = getChatInput();
    const ctx = getActiveChatContext();
    console.log("[Sti-Key] Committing sticker selection:", {
      tag: chosen.tag,
      id: chosen.id,
      ctx,
    });

    const hasAnyIdentifier = Boolean(
      ctx.chatJid ||
      ctx.chatTitle ||
      ctx.isSelfChat ||
      (ctx.recentStanzaIds && ctx.recentStanzaIds.length > 0)
    );

    if (!hasAnyIdentifier) {
      console.warn("[Sti-Key] No destination chat detected. Aborting dispatch.");
      const hint = pickerElem?.querySelector(".stikey-hint");
      if (hint) {
        hint.textContent = "Can't tell which chat this is. Click a message, then try again.";
        hint.classList.add("stikey-error");
      }
      return;
    }

    clearWhatsAppInput(inputEl);
    hidePicker();

    dispatchSticker({
      stickerId: chosen.id,
      chatJid: ctx.chatJid,
      chatTitle: ctx.chatTitle,
      isSelfChat: ctx.isSelfChat,
      recentStanzaIds: ctx.recentStanzaIds,
      quotedStanzaId: ctx.quotedStanzaId,
      quotedParticipant: ctx.quotedParticipant,
      quotedFromMe: ctx.quotedFromMe,
      quotedText: ctx.quotedText,
    });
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

      const text = cleanInputText(target.innerText || target.textContent || "");
      const match = text.match(/^\.([a-zA-Z0-9_-]{1,32})$/);

      if (match) {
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

  // Pre-send capture-phase keyboard interception
  window.addEventListener(
    "keydown",
    (e) => {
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

  console.log("[Sti-Key] WhatsApp Web Live Autocomplete Extension initialized.");
})();
