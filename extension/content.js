(function () {
  const extensionApi = typeof chrome !== "undefined" ? chrome : browser;

  // An extension reload leaves the old copy of this script listening in the tab. The new copy
  // switches it off, otherwise one Enter would send once per copy
  window.dispatchEvent(new Event("stikey-content-dispose"));
  const lifetime = new AbortController();
  const signal = lifetime.signal;
  window.addEventListener(
    "stikey-content-dispose",
    () => {
      lifetime.abort();
      pickerElem?.remove();
    },
    { once: true, signal }
  );
  let activeCandidates = [];
  let selectedIndex = 0;
  let pickerElem = null;
  let activeQuery = "";
  let debounceTimer = null;
  let isPickerOpen = false;
  let pendingName = null;
  let statusTimer = null;
  let bridgeSeq = 0;

  function cleanInputText(str) {
    if (!str) return "";
    return str.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  }

  // Builds elements instead of HTML strings: tags can hold anything (renames, backups from others)
  function h(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }

  function icon(path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": "true" })) svg.setAttribute(k, v);
    const stroke = { d: path, fill: "none", stroke: "currentColor", "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round" };
    for (const [k, v] of Object.entries(stroke)) line.setAttribute(k, v);
    svg.append(line);
    return svg;
  }

  // Runtime messages are JSON, so sticker files travel as data URLs
  function bytesToDataUrl(bytes) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(new Blob([bytes], { type: "image/webp" }));
    });
  }

  // Ask page.js (running in WhatsApp's own page) for the exact chat, reply, or to send
  // Sends and downloads wait for WhatsApp's own result. Only the quick context lookup has a
  // time limit, so a missing page.js (tab opened before the extension loaded) shows up fast
  function bridge(op, args) {
    return new Promise((resolve, reject) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}-${++bridgeSeq}`;
      const timer =
        op === "context" &&
        setTimeout(() => {
          window.removeEventListener("message", onReply);
          reject(new Error("Sti-Key can't reach WhatsApp Web. Reload the WhatsApp tab."));
        }, 5000);
      function onReply(e) {
        if (e.source !== window || e.data?.source !== "stikey-page" || e.data.id !== id) return;
        window.removeEventListener("message", onReply);
        clearTimeout(timer);
        if (e.data.ok) resolve(e.data.data);
        else reject(new Error(e.data.error));
      }
      window.addEventListener("message", onReply, { signal });
      window.postMessage({ source: "stikey", id, op, args }, "*");
    });
  }

  function getChatInput() {
    return (
      document.querySelector("#main footer div[contenteditable='true'][role='textbox']") ||
      document.querySelector("#main footer div[contenteditable='true']") ||
      document.querySelector("footer div[contenteditable='true']")
    );
  }

  function positionAboveChatBar() {
    const footer = document.querySelector("#main footer") || document.querySelector("footer");
    if (!footer) return;
    const rect = footer.getBoundingClientRect();
    pickerElem.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    pickerElem.style.left = `${rect.left + 12}px`;
    pickerElem.style.maxWidth = `${rect.width - 24}px`;
  }

  const CHECK_PATH = "M5 12.5l4.5 4.5L19 7.5";
  const CLOSE_PATH = "M6.5 6.5l11 11M17.5 6.5l-11 11";

  // Like WhatsApp's emoji bar: a click elsewhere or a chat switch closes the strip and any pending prompt
  function dismissPicker() {
    if (pendingName) return finishName("");
    if (isPickerOpen) hidePicker();
  }

  // \save typed in WhatsApp Web: the text is never sent, the replied sticker goes into the library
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

  async function startSave(tag) {
    let ctx;
    try {
      ctx = await bridge("context");
    } catch (err) {
      showStatus(err.message, { error: true, hideAfter: 4000 });
      return;
    }
    if (!ctx.quoted) {
      showStatus("Reply to a sticker, then type \\save to keep it.", { error: true, hideAfter: 4000 });
      return;
    }
    if (ctx.quoted.type !== "sticker") {
      showStatus("That's not a sticker. Reply to a sticker to save it.", { error: true, hideAfter: 4000 });
      return;
    }
    clearComposer();
    if (tag) saveQuoted(ctx, tag);
    else showNamePrompt(ctx);
  }

  function saveQuoted(ctx, tag) {
    showStatus("Saving...");
    (async () => {
      const { bytes } = await bridge("download-quoted", { quotedId: ctx.quoted.id });
      const dataUrl = await bytesToDataUrl(bytes);
      const res = await extensionApi.runtime.sendMessage({ type: "SAVE_STICKER", dataUrl, tag: tag || undefined });
      if (!res?.success) throw new Error(res?.error || "the extension didn't answer");
      showStatus(`Saved as \\${res.tag}`, { hideAfter: 1800 });
      closeReplyPreviewIfOpen();
    })().catch((err) => showStatus(`Couldn't save: ${err.message}`, { error: true, hideAfter: 4000 }));
  }

  function showNamePrompt(ctx) {
    if (!pickerElem) createPickerElement();
    clearTimeout(statusTimer);
    pendingName = ctx;
    positionAboveChatBar();
    const button = (kind, label, title, path) =>
      h("button", { type: "button", class: `stikey-confirm-btn ${kind}`, "aria-label": label, title }, icon(path));
    pickerElem.replaceChildren(
      h(
        "div",
        { class: "stikey-confirm stikey-name", role: "dialog", "aria-label": "Name this sticker" },
        h("span", { class: "stikey-confirm-text" }, "Name this sticker"),
        h(
          "label",
          { class: "stikey-name-field" },
          h("span", { "aria-hidden": "true" }, "\\"),
          h("input", { type: "text", maxlength: 32, spellcheck: "false", placeholder: "untitled", "aria-label": "Sticker tag" })
        ),
        button("stikey-yes", "Save", "Save (Enter)", CHECK_PATH),
        button("stikey-no", "Save as untitled", "Skip naming (Esc)", CLOSE_PATH)
      )
    );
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

  // WhatsApp Web shows a sent sticker a moment later, so say what's going on
  function showStatus(text, { error = false, hideAfter = 0 } = {}) {
    if (!pickerElem) createPickerElement();
    clearTimeout(statusTimer);
    positionAboveChatBar();
    pickerElem.replaceChildren(h("div", { class: `stikey-status${error ? " stikey-error" : ""}`, role: "status" }, text));
    pickerElem.style.display = "block";
    if (hideAfter) statusTimer = setTimeout(hidePicker, hideAfter);
  }

  function createPickerElement() {
    if (pickerElem) return pickerElem;

    pickerElem = document.createElement("div");
    pickerElem.id = "stikey-floating-picker";
    pickerElem.style.display = "none";
    document.body.appendChild(pickerElem);
    return pickerElem;
  }

  // The chosen tag, with its place in the strip when there's more than one
  function tagLabel() {
    const count = activeCandidates.length;
    const label = [`\\${activeCandidates[selectedIndex].tag}`];
    if (count > 1) label.push(h("span", { class: "stikey-count" }, `${selectedIndex + 1}/${count}`));
    return label;
  }

  function renderPicker() {
    if (!pickerElem) createPickerElement();
    clearTimeout(statusTimer);
    if (activeCandidates.length === 0) {
      hidePicker();
      return;
    }

    positionAboveChatBar();

    pickerElem.replaceChildren(
      h(
        "div",
        { class: "stikey-strip" },
        ...activeCandidates.map((stk, idx) =>
          h(
            "button",
            {
              type: "button",
              class: `stikey-item${idx === selectedIndex ? " stikey-selected" : ""}`,
              "data-index": idx,
              "aria-label": `\\${stk.tag}`,
            },
            h("img", { src: stk.dataUrl, alt: "", class: "stikey-img" })
          )
        )
      ),
      h(
        "div",
        { class: "stikey-meta" },
        h("span", { class: "stikey-tag" }, ...tagLabel()),
        h("span", { class: "stikey-hint" }, "Enter to send, Esc to close")
      )
    );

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
    pickerElem.querySelector(".stikey-tag")?.replaceChildren(...tagLabel());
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

  // WhatsApp's buttons react to the whole press sequence, a bare click() is ignored
  function closeReplyPreviewIfOpen() {
    const cancel = document.querySelector("#main footer button[aria-label='Cancel']");
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      cancel?.dispatchEvent(new MouseEvent(type, { bubbles: true }));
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

  function showPickerError(message) {
    const hint = pickerElem?.querySelector(".stikey-hint");
    if (hint) {
      hint.textContent = message;
      hint.classList.add("stikey-error");
    } else {
      showStatus(message, { error: true, hideAfter: 4000 });
    }
  }

  async function stickerBytes(sticker) {
    let dataUrl = sticker.dataUrl;
    if (!dataUrl) {
      const res = await extensionApi.runtime.sendMessage({ type: "GET_STICKER_DATA", id: sticker.id });
      if (!res?.success) throw new Error("Couldn't load that sticker.");
      dataUrl = res.dataUrl;
    }
    return (await fetch(dataUrl)).arrayBuffer();
  }

  // Shared by the tag picker and the side panel. onReady runs once the chat is known,
  // so the picker can remove the typed tag before the send finishes
  async function sendSticker(sticker, onReady) {
    try {
      const ctx = await bridge("context");
      if (!ctx.chatId) throw new Error("Open a chat in WhatsApp Web first.");
      onReady?.();
      showStatus("Sending...");
      const bytes = await stickerBytes(sticker);
      await bridge("send", { bytes, chatId: ctx.chatId, quotedId: ctx.quoted?.id });
      showStatus("Sent", { hideAfter: 1200 });
      if (ctx.quoted) closeReplyPreviewIfOpen();
      return { ok: true };
    } catch (err) {
      showStatus(`Couldn't send: ${err.message}`, { error: true, hideAfter: 4000 });
      return { ok: false, error: err.message };
    }
  }

  function commitSelection(idx) {
    const chosen = activeCandidates[idx];
    if (!chosen) {
      hidePicker();
      return;
    }
    const query = activeQuery;
    hidePicker();
    sendSticker(chosen, () => removeTagFromInput(query));
  }

  // Live input monitoring for as-you-type autocomplete
  document.addEventListener(
    "input",
    (e) => {
      if (!e.isTrusted) return;

      const target = e.target;
      if (!target || !(target.isContentEditable || target.getAttribute("contenteditable") === "true")) {
        return;
      }

      const before = textBeforeCaret(target);
      const match = before === null ? null : cleanInputText(before).match(/(?:^|\s)\\([a-zA-Z0-9_-]{1,32})$/);

      if (match && match[1].toLowerCase() !== "save") {
        const query = match[1];
        activeQuery = query;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(async () => {
          const results = await searchStickers(query);
          // Typing went on, or something closed the strip meanwhile: a late result must not touch it
          if (activeQuery !== query) return;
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
    { capture: true, signal }
  );

  document.addEventListener(
    "mousedown",
    (e) => {
      if (pickerElem && !pickerElem.contains(e.target)) dismissPicker();
    },
    { capture: true, signal }
  );

  // Keyboard chat switches move focus to a new message box. Focus moving into our own name popup isn't one
  document.addEventListener(
    "focusout",
    (e) => {
      if (e.target.closest?.("#main footer") && !pickerElem?.contains(e.relatedTarget)) dismissPicker();
    },
    { capture: true, signal }
  );

  const EXPORT_OPS = new Set(["sticker-sources", "list-stickers", "export-sticker"]);

  // Side panel clicks land here and go through the same path as a typed tag
  extensionApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "PANEL_SEND") {
      sendSticker(message.sticker).then(sendResponse);
      return true;
    }
    // Export from WhatsApp: the panel drives it, page.js does the WhatsApp side
    if (message.type === "PANEL_EXPORT" && EXPORT_OPS.has(message.op)) {
      (async () => {
        const data = await bridge(message.op, message.args);
        if (data?.bytes) {
          data.dataUrl = await bytesToDataUrl(data.bytes);
          delete data.bytes;
        }
        return { ok: true, data };
      })()
        .catch((err) => ({ ok: false, error: err.message }))
        .then(sendResponse);
      return true;
    }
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
    { capture: true, signal }
  );

  // Tell the side panel which theme WhatsApp is in, it follows unless you pick one there
  function reportTheme() {
    const waTheme = document.body.classList.contains("dark") ? "dark" : "light";
    extensionApi.storage.local.set({ waTheme });
  }
  reportTheme();
  const themeWatch = new MutationObserver(reportTheme);
  themeWatch.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  signal.addEventListener("abort", () => themeWatch.disconnect());

  console.log("[Sti-Key] WhatsApp Web Live Autocomplete Extension initialized.");
})();
