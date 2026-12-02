// @vitest-environment jsdom
// Runs the real extension/page.js against a stand-in for WhatsApp Web's internal modules.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const PAGE_JS = readFileSync(resolve(__dirname, "../../extension/page.js"), "utf8");

// A message key like WhatsApp's: String() gives the full id, .id is the short one
const msgKey = (id: string, chat = "123@g.us", fromMe = false) => ({
  id,
  fromMe,
  toString: () => `${fromMe}_${chat}_${id}${fromMe ? "_out" : ""}`,
});

interface FakeWhatsApp {
  sent: { args: any; opts: any; type: string }[];
  downloads: any[];
}

function fakeWhatsApp(
  opts: {
    chats?: any[];
    favourites?: any[];
    recent?: any[];
    msgs?: any[];
    sendResult?: string;
    missing?: string[];
  } = {}
): FakeWhatsApp {
  const wa: FakeWhatsApp = { sent: [], downloads: [] };
  const list = (items: any[] = []) => ({ getModelsArray: () => items });
  const modules: Record<string, any> = {
    WAWebCollections: {
      Chat: list(opts.chats),
      FavoriteSticker: list(opts.favourites),
      RecentStickerMD: list(opts.recent),
      Msg: list(opts.msgs),
    },
    WAWebMediaOpaqueData: { createFromData: async (blob: Blob, type: string) => ({ blob, type }) },
    WAWebPrepRawMedia: {
      prepRawMedia: (opaque: any, prepOpts: any) => ({
        waitForPrep: async () => {},
        sendToChat: async (args: any) => {
          wa.sent.push({ args, opts: prepOpts, type: opaque.type });
          return { messageSendResult: opts.sendResult ?? "OK" };
        },
      }),
    },
    WAWebSendMsgResultAction: { SendMsgResult: { OK: "OK" } },
    WAWebDownloadManager: {
      downloadManager: {
        downloadAndMaybeDecrypt: async (args: any) => {
          wa.downloads.push(args);
          return new TextEncoder().encode(`file:${args.filehash}`).buffer;
        },
      },
    },
  };
  for (const name of opts.missing ?? []) delete modules[name];
  (window as any).require = (name: string) => {
    if (!(name in modules)) throw new Error(`Requiring unknown module "${name}"`);
    return modules[name];
  };
  return wa;
}

const chat = (overrides: any = {}) => ({
  id: { _serialized: "123@g.us" },
  active: true,
  composeQuotedMsg: null,
  msgs: { getModelsArray: () => [] },
  ...overrides,
});

function loadPage() {
  new Function(PAGE_JS)();
}

// Sends a request the way content.js does and waits for page.js to answer it
function ask(op: string, args?: any, id: string = crypto.randomUUID()): Promise<any> {
  return new Promise((done) => {
    const onReply = (e: MessageEvent) => {
      if (e.data?.source !== "stikey-page" || e.data.id !== id) return;
      window.removeEventListener("message", onReply);
      done(e.data);
    };
    window.addEventListener("message", onReply);
    window.dispatchEvent(new MessageEvent("message", { data: { source: "stikey", id, op, args }, source: window }));
  });
}

const sticker = new Uint8Array([1, 2, 3]).buffer;

beforeEach(() => {
  // Each test loads a fresh page.js; the previous copy is switched off by its dispose event
  delete (window as any).require;
});

describe("context", () => {
  it("reports no chat when none is open", async () => {
    fakeWhatsApp({ chats: [chat({ active: false })] });
    loadPage();
    expect((await ask("context")).data).toEqual({ chatId: null });
  });

  it("gives the reply's full key, its short id and its type", async () => {
    const quoted = { id: msgKey("ABC", "123@g.us", true), type: "sticker" };
    fakeWhatsApp({ chats: [chat({ composeQuotedMsg: quoted })] });
    loadPage();
    expect((await ask("context")).data).toEqual({
      chatId: "123@g.us",
      quoted: { id: "true_123@g.us_ABC_out", keyId: "ABC", type: "sticker" },
    });
  });
});

describe("send", () => {
  it("sends as a sticker with no reply", async () => {
    const wa = fakeWhatsApp({ chats: [chat()] });
    loadPage();
    const res = await ask("send", { bytes: sticker, chatId: "123@g.us" });
    expect(res.ok).toBe(true);
    expect(wa.sent).toHaveLength(1);
    expect(wa.sent[0].opts).toEqual({ asSticker: true });
    expect(wa.sent[0].type).toBe("image/webp");
    expect(wa.sent[0].args.options).toEqual({});
  });

  it("quotes exactly the message in the reply bar", async () => {
    const quoted = { id: msgKey("ABC"), type: "chat" };
    const wa = fakeWhatsApp({ chats: [chat({ composeQuotedMsg: quoted })] });
    loadPage();
    const res = await ask("send", { bytes: sticker, chatId: "123@g.us", quotedId: "false_123@g.us_ABC" });
    expect(res.ok).toBe(true);
    expect(wa.sent[0].args.options.quotedMsg).toBe(quoted);
  });

  it("refuses to send after a chat switch", async () => {
    const wa = fakeWhatsApp({ chats: [chat({ id: { _serialized: "999@c.us" } })] });
    loadPage();
    const res = await ask("send", { bytes: sticker, chatId: "123@g.us" });
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining("You switched chats") });
    expect(wa.sent).toHaveLength(0);
  });

  it("refuses when the reply changed or appeared", async () => {
    const quoted = { id: msgKey("NEW"), type: "chat" };
    const wa = fakeWhatsApp({ chats: [chat({ composeQuotedMsg: quoted })] });
    loadPage();
    const changed = await ask("send", { bytes: sticker, chatId: "123@g.us", quotedId: "false_123@g.us_OLD" });
    const appeared = await ask("send", { bytes: sticker, chatId: "123@g.us" });
    expect(changed.error).toContain("The reply changed");
    expect(appeared.error).toContain("The reply changed");
    expect(wa.sent).toHaveLength(0);
  });

  it.each([
    ["ERROR_NETWORK", "lost the connection"],
    ["ERROR_UPLOAD", "couldn't upload"],
    ["ERROR_EXPIRED", "expired"],
    ["ERROR_CANCELLED", "cancelled"],
    ["ERROR_RATE_LIMIT", "limiting sends"],
    ["ERROR_SOMETHING_NEW", "ERROR_SOMETHING_NEW"],
  ])("turns WhatsApp's %s into a readable failure", async (code, text) => {
    fakeWhatsApp({ chats: [chat()], sendResult: code });
    loadPage();
    const res = await ask("send", { bytes: sticker, chatId: "123@g.us" });
    expect(res.ok).toBe(false);
    expect(res.error).toContain(text);
  });
});

describe("staying safe across WhatsApp and extension changes", () => {
  it("says WhatsApp changed when a module is gone", async () => {
    fakeWhatsApp({ chats: [chat()], missing: ["WAWebPrepRawMedia"] });
    loadPage();
    const res = await ask("send", { bytes: sticker, chatId: "123@g.us" });
    expect(res.error).toBe("WhatsApp Web changed, Sti-Key needs an update.");
  });

  it("waits while WhatsApp Web is still loading", async () => {
    loadPage();
    expect((await ask("context")).error).toContain("still loading");
  });

  it("answers a repeated request id only once", async () => {
    const wa = fakeWhatsApp({ chats: [chat()] });
    loadPage();
    await ask("send", { bytes: sticker, chatId: "123@g.us" }, "same-id");
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { source: "stikey", id: "same-id", op: "send", args: { bytes: sticker, chatId: "123@g.us" } },
        source: window,
      })
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(wa.sent).toHaveLength(1);
  });

  it("lets only the newest copy answer after a reload", async () => {
    const wa = fakeWhatsApp({ chats: [chat()] });
    loadPage();
    loadPage();
    loadPage();
    await ask("send", { bytes: sticker, chatId: "123@g.us" });
    await new Promise((r) => setTimeout(r, 20));
    expect(wa.sent).toHaveLength(1);
  });

  it("ignores messages from other sources and rejects unknown requests", async () => {
    fakeWhatsApp({ chats: [chat()] });
    loadPage();
    expect((await ask("delete-everything")).error).toContain("Unknown request");
  });
});

describe("\\save download", () => {
  it("only downloads stickers", async () => {
    fakeWhatsApp({ chats: [chat({ composeQuotedMsg: { id: msgKey("T"), type: "chat" } })] });
    loadPage();
    expect((await ask("download-quoted", { quotedId: "false_123@g.us_T" })).error).toContain("not a sticker");
  });

  it("downloads the replied sticker with the fields WhatsApp needs", async () => {
    const quoted = {
      id: msgKey("S"),
      type: "sticker",
      directPath: "/v/1",
      filehash: "HASH",
      encFilehash: "ENC",
      mediaKey: "KEY",
      mediaKeyTimestamp: 1,
      mimetype: "image/webp",
    };
    const wa = fakeWhatsApp({ chats: [chat({ composeQuotedMsg: quoted })] });
    loadPage();
    const res = await ask("download-quoted", { quotedId: "false_123@g.us_S" });
    expect(res.ok).toBe(true);
    expect(new TextDecoder().decode(res.data.bytes)).toBe("file:HASH");
    expect(wa.downloads[0]).toMatchObject({ directPath: "/v/1", mimetype: "image/webp", type: "sticker" });
    expect(wa.downloads[0].downloadQpl).toBeTruthy();
  });

  it("refuses when the reply moved to another message", async () => {
    fakeWhatsApp({ chats: [chat({ composeQuotedMsg: { id: msgKey("S"), type: "sticker" } })] });
    loadPage();
    expect((await ask("download-quoted", { quotedId: "false_123@g.us_OTHER" })).error).toContain("reply changed");
  });
});

describe("export from WhatsApp", () => {
  const media = (hash: string, withPath = true) => ({
    filehash: hash,
    encFilehash: `enc-${hash}`,
    mediaKey: `key-${hash}`,
    mediaKeyTimestamp: 1,
    mimetype: "image/webp",
    ...(withPath ? { directPath: `/v/${hash}` } : {}),
  });

  it("counts distinct stickers, not messages", async () => {
    const msgs = [
      { type: "sticker", ...media("A") },
      { type: "sticker", ...media("A") },
      { type: "sticker", ...media("B") },
      { type: "chat" },
    ];
    fakeWhatsApp({
      chats: [chat({ msgs: { getModelsArray: () => msgs } })],
      favourites: [{ sticker: media("A") }, { sticker: media("A") }, { sticker: media("C") }],
      recent: [{ sticker: media("D", false) }],
    });
    loadPage();
    expect((await ask("sticker-sources")).data).toEqual({ favourites: 2, recent: 1, chat: 2 });
  });

  it("finds recent stickers through favourites and messages, and counts the rest as missing", async () => {
    fakeWhatsApp({
      chats: [chat()],
      favourites: [{ sticker: media("R1") }],
      msgs: [{ type: "sticker", ...media("R2") }],
      recent: [{ sticker: media("R1", false) }, { sticker: media("R2", false) }, { sticker: media("GONE", false) }],
    });
    loadPage();
    expect((await ask("list-stickers", { source: "recent" })).data).toEqual({ hashes: ["R1", "R2"], missing: 1 });
  });

  it("lists the open chat's stickers once each, also on a second run", async () => {
    const msgs = [
      { type: "sticker", ...media("A") },
      { type: "sticker", ...media("A") },
    ];
    fakeWhatsApp({ chats: [chat({ msgs: { getModelsArray: () => msgs } })] });
    loadPage();
    expect((await ask("list-stickers", { source: "chat" })).data.hashes).toEqual(["A"]);
    expect((await ask("list-stickers", { source: "chat" })).data.hashes).toEqual(["A"]);
  });

  it("downloads a listed sticker and refuses unknown ones", async () => {
    const wa = fakeWhatsApp({ chats: [chat()], favourites: [{ sticker: media("F") }] });
    loadPage();
    await ask("list-stickers", { source: "favourites" });
    const res = await ask("export-sticker", { hash: "F" });
    expect(new TextDecoder().decode(res.data.bytes)).toBe("file:F");
    expect(wa.downloads[0].directPath).toBe("/v/F");
    expect((await ask("export-sticker", { hash: "NOPE" })).error).toContain("isn't available");
  });

  it("rejects an unknown source", async () => {
    fakeWhatsApp({ chats: [chat()] });
    loadPage();
    expect((await ask("list-stickers", { source: "everything" })).error).toContain("Unknown sticker source");
  });
});
