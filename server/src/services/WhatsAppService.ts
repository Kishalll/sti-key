import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  jidNormalizedUser,
  BufferJSON,
  type WASocket,
  type WAMessage,
  type Contact,
  type GroupParticipant,
} from "@whiskeysockets/baileys";
import pino from "pino";
import qrcode from "qrcode";
import fs from "node:fs";
import path from "node:path";
import { v4 as uuidv4 } from "uuid";
import { wsService } from "../ws/WebSocketService.js";
import { tagIndex } from "./TagIndexService.js";
import { mediaConverter } from "./MediaConverterService.js";
import { StickerRecord } from "../types/index.js";
import { db } from "../db/index.js";

const MESSAGE_ID_LIMIT = 50000;

export type QuoteLevel = "full" | "text" | "none";

// Thrown before sending when a reply was asked for but can't be attached
export class QuoteUnavailableError extends Error {}

export interface PendingTrigger {
  triggerId: string;
  msg: WAMessage;
  timer: NodeJS.Timeout;
  candidates: StickerRecord[];
}

export interface ParsedTrigger {
  type: "save" | "tag" | "ignore";
  tag?: string;
  quotedSticker?: boolean;
}

export class WhatsAppService {
  private sock: WASocket | null = null;
  private authDir: string;
  private stickersDir: string;
  private pendingTriggers = new Map<string, PendingTrigger>();
  private isConnecting = false;
  private knownChats = new Map<string, string>();
  private lastActiveJid: string | null = null;
  private recentMessagesMap = new Map<string, WAMessage>();
  private maxCachedMessages: number;
  private groupMembers = new Map<string, { at: number; participants: GroupParticipant[] }>();

  constructor() {
    this.authDir = path.resolve(process.cwd(), "../storage/auth_info");
    this.stickersDir = path.resolve(process.cwd(), "../storage/stickers");

    const envLimit = parseInt(process.env.WA_MESSAGE_CACHE_LIMIT || "150", 10);
    this.maxCachedMessages = !isNaN(envLimit) && envLimit > 0 ? envLimit : 150;

    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
    if (!fs.existsSync(this.stickersDir)) {
      fs.mkdirSync(this.stickersDir, { recursive: true });
    }

    // Connect WebSocket listeners
    wsService.onPickerSelect = (triggerId, stickerId) => {
      this.handlePickerSelect(triggerId, stickerId);
    };
    wsService.onPickerCancel = (triggerId) => {
      this.handlePickerCancel(triggerId);
    };

    this.loadChatCache();
  }

  private loadChatCache(): void {
    const rows = db.prepare("SELECT jid, name FROM chats").all() as { jid: string; name: string }[];
    for (const row of rows) this.knownChats.set(row.jid, row.name);
    db.prepare(
      `DELETE FROM message_chats WHERE seen_at < (
        SELECT seen_at FROM message_chats ORDER BY seen_at DESC LIMIT 1 OFFSET ${MESSAGE_ID_LIMIT}
      )`
    ).run();
    console.log(`[WA CACHE] Loaded ${rows.length} known chats`);
  }

  private inTransaction(fn: () => void): void {
    db.exec("BEGIN");
    try {
      fn();
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      console.error("[WA CACHE ERROR]", err);
    }
  }

  // Saved contact names and group subjects win, push names only fill gaps
  private rememberChat(jid: string | null | undefined, name: string | null | undefined, weak = false): void {
    if (!jid || !name) return;
    const current = this.knownChats.get(jid);
    if (current === name || (weak && current)) return;
    this.knownChats.set(jid, name);
    db.prepare(
      "INSERT INTO chats (jid, name) VALUES (?, ?) ON CONFLICT(jid) DO UPDATE SET name = excluded.name"
    ).run(jid, name);
  }

  // A contact can show up as its phone JID or its LID, remember both
  private rememberContact(contact: Partial<Contact>): void {
    const name = contact.name || contact.notify;
    const weak = !contact.name;
    for (const jid of new Set([contact.id, contact.lid, contact.phoneNumber])) {
      this.rememberChat(jid, name, weak);
    }
  }

  private rememberMessages(messages: WAMessage[]): void {
    // A relink re-sends history, so fill in content for rows stored without it
    const upsert = db.prepare(
      `INSERT INTO message_chats (msg_id, jid, seen_at, message) VALUES (?, ?, ?, ?)
       ON CONFLICT(msg_id) DO UPDATE SET message = COALESCE(message_chats.message, excluded.message)`
    );
    const now = Date.now();
    this.inTransaction(() => {
      for (const m of messages) {
        if (!m.key.id || !m.key.remoteJid) continue;
        const body = m.message ? JSON.stringify(m, BufferJSON.replacer) : null;
        upsert.run(m.key.id, m.key.remoteJid, now, body);
      }
    });
  }

  private loadMessage(msgId: string): WAMessage | null {
    const cached = this.recentMessagesMap.get(msgId);
    if (cached?.message) return cached;
    const row = db.prepare("SELECT message FROM message_chats WHERE msg_id = ?").get(msgId) as
      | { message: string | null }
      | undefined;
    return row?.message ? (JSON.parse(row.message, BufferJSON.reviver) as WAMessage) : null;
  }

  private chatForMessageId(msgId: string): string | null {
    const cached = this.recentMessagesMap.get(msgId)?.key.remoteJid;
    if (cached) return cached;
    const row = db.prepare("SELECT jid FROM message_chats WHERE msg_id = ?").get(msgId) as
      | { jid: string }
      | undefined;
    return row?.jid ?? null;
  }

  public parseMessage(msg: WAMessage): ParsedTrigger {
    if (!msg.key.fromMe || !msg.message) {
      return { type: "ignore" };
    }

    const text = (
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      ""
    ).trim();

    if (!text.startsWith("\\")) {
      return { type: "ignore" };
    }

    // 1. Check for \save command
    const saveMatch = text.match(/^\\save(?:\s+([a-zA-Z0-9_-]+))?$/i);
    if (saveMatch) {
      const quotedMsg = msg.message.extendedTextMessage?.contextInfo?.quotedMessage;
      const hasSticker = Boolean(quotedMsg?.stickerMessage);
      const tag = saveMatch[1]?.trim() || tagIndex.getNextUntitledTag();
      return {
        type: "save",
        tag: tagIndex.normalizeTag(tag),
        quotedSticker: hasSticker,
      };
    }

    // 2. Check for .tag trigger
    const tagMatch = text.match(/^\\([a-zA-Z0-9_-]+)$/);
    if (tagMatch) {
      return {
        type: "tag",
        tag: tagIndex.normalizeTag(tagMatch[1]),
      };
    }

    return { type: "ignore" };
  }

  public buildQuotedOption(msg: WAMessage): any {
    const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
    if (contextInfo?.stanzaId && contextInfo?.quotedMessage) {
      return {
        quoted: {
          key: {
            remoteJid: msg.key.remoteJid,
            id: contextInfo.stanzaId,
            participant: contextInfo.participant,
          },
          message: contextInfo.quotedMessage,
        },
      };
    }
    return undefined;
  }

  public async refreshKnownGroups(): Promise<void> {
    if (!this.sock) return;
    try {
      const groups = await this.sock.groupFetchAllParticipating();
      this.inTransaction(() => {
        for (const [jid, metadata] of Object.entries(groups)) this.rememberChat(jid, metadata.subject);
      });
      console.log(`[WA SYNC] Cached ${Object.keys(groups).length} participating groups in memory`);
    } catch (err) {
      console.error("[WA SYNC ERROR] Failed to fetch participating groups:", err);
    }
  }

  public async connect(): Promise<void> {
    if (this.isConnecting || this.sock) return;
    this.isConnecting = true;

    try {
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      this.sock = makeWASocket({
        auth: state,
        printQRInTerminal: false,
        logger: pino({ level: "silent" }),
      });

      this.sock.ev.on("creds.update", saveCreds);

      this.sock.ev.on("connection.update", async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          const qrDataUrl = await qrcode.toDataURL(qr);
          wsService.broadcastStatus("qr_ready", qrDataUrl);
        }

        if (connection === "open") {
          wsService.broadcastStatus("connected", null);
          this.refreshKnownGroups().catch(() => {});
        } else if (connection === "close") {
          const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

          this.sock = null;
          this.isConnecting = false;
          wsService.broadcastStatus("disconnected", null);

          if (shouldReconnect) {
            setTimeout(() => this.connect(), 3000);
          }
        }
      });

      // Full contact list and recent history only arrive right after linking
      this.sock.ev.on("messaging-history.set", ({ chats, contacts, messages }) => {
        this.inTransaction(() => {
          for (const chat of chats) this.rememberChat(chat.id, chat.name);
          for (const contact of contacts) this.rememberContact(contact);
        });
        this.rememberMessages(messages);
        console.log(
          `[WA SYNC] History: ${chats.length} chats, ${contacts.length} contacts, ${messages.length} messages`
        );
      });

      this.sock.ev.on("chats.upsert", (chats) => {
        this.inTransaction(() => {
          for (const chat of chats) this.rememberChat(chat.id, chat.name);
        });
      });

      this.sock.ev.on("contacts.upsert", (contacts) => {
        this.inTransaction(() => {
          for (const contact of contacts) this.rememberContact(contact);
        });
      });

      this.sock.ev.on("contacts.update", (updates) => {
        this.inTransaction(() => {
          for (const update of updates) this.rememberContact(update);
        });
      });

      this.sock.ev.on("messages.upsert", async ({ messages, type }) => {
        for (const msg of messages) {
          if (msg.key.id) {
            this.recentMessagesMap.set(msg.key.id, msg);
            if (this.recentMessagesMap.size > this.maxCachedMessages) {
              const oldestKey = this.recentMessagesMap.keys().next().value;
              if (oldestKey) this.recentMessagesMap.delete(oldestKey);
            }
          }
          const jid = msg.key.remoteJid;
          if (jid) {
            this.lastActiveJid = jid;
            // In groups pushName is the sender, and on our own messages it's us
            if (!msg.key.fromMe && !jid.endsWith("@g.us")) this.rememberChat(jid, msg.pushName, true);
          }
        }
        this.rememberMessages(messages);

        if (type !== "notify") return;
        for (const msg of messages) {
          await this.handleMessage(msg);
        }
      });
    } catch (err) {
      console.error("WhatsApp connection error:", err);
      this.sock = null;
      this.isConnecting = false;
      wsService.broadcastStatus("disconnected", null);
    }
  }

  public async handleMessage(msg: WAMessage): Promise<void> {
    const parsed = this.parseMessage(msg);
    const chatJid = msg.key.remoteJid;
    const text = (
      msg.message?.conversation ||
      msg.message?.extendedTextMessage?.text ||
      ""
    ).trim();

    if (text) {
      console.log(`[WA MSG DETECTED] chat: ${chatJid || "unknown"}, fromMe: ${msg.key.fromMe}, text: "${text}", parsedType: ${parsed.type}`);
    }

    if (parsed.type === "ignore") return;
    if (!chatJid) return;

    // Handle \save command
    if (parsed.type === "save") {
      if (!parsed.quotedSticker) {
        console.log(`[WA SAVE IGNORED] \save was sent but does not quote a sticker message`);
        return;
      }

      console.log(`[WA SAVE EXECUTING] Saving sticker with tag "${parsed.tag}" in chat ${chatJid}`);
      const quotedMsg = msg.message?.extendedTextMessage?.contextInfo?.quotedMessage;

      // Delete \save trigger message immediately from chat
      if (this.sock) {
        try {
          await this.sock.sendMessage(chatJid, { delete: msg.key });
          console.log(`[WA SAVE CLEANUP] Deleted \save trigger message from ${chatJid}`);
        } catch {
          // Ignored
        }
      }

      try {
        await this.storeSticker({ key: msg.key, message: quotedMsg } as WAMessage, parsed.tag!);
      } catch (err) {
        console.error("Failed to save sticker from chat:", err);
        wsService.broadcastToast({ status: "error", message: "Unable to save sticker" });
      }
      return;
    }

    // Handle .tag trigger from chat
    if (parsed.type === "tag" && parsed.tag) {
      const candidates = tagIndex.searchSimilar(parsed.tag);
      if (candidates.length === 0) {
        return;
      }

      // Fast path: send top candidate directly without dashboard popup
      await this.sendStickerAndCleanUp(msg, candidates[0]);
    }
  }

  public async sendStickerAndCleanUp(msg: WAMessage, sticker: StickerRecord): Promise<void> {
    if (!this.sock) return;

    const chatJid = msg.key.remoteJid;
    if (!chatJid) return;

    console.log(`[WA CHAT TRIGGER] .tag message intercepted: sending "${sticker.tag}" to ${chatJid} and deleting trigger text`);

    const stickerPath = path.join(this.stickersDir, sticker.file_path);
    if (!fs.existsSync(stickerPath)) return;

    const stickerBuffer = await fs.promises.readFile(stickerPath);
    const quotedOption = this.buildQuotedOption(msg);

    // Send sticker first
    await this.sock.sendMessage(chatJid, { sticker: stickerBuffer }, quotedOption);

    // Delete trigger message after send confirmation
    try {
      await this.sock.sendMessage(chatJid, { delete: msg.key });
      console.log(`[WA CHAT TRIGGER] Deleted original .tag text message in ${chatJid}`);
    } catch (err) {
      console.error(`[WA CHAT TRIGGER] Failed to delete trigger text message:`, err);
    }
  }

  public async handlePickerSelect(triggerId: string, stickerId: string): Promise<void> {
    const pending = this.pendingTriggers.get(triggerId);
    if (!pending) return;

    clearTimeout(pending.timer);
    this.pendingTriggers.delete(triggerId);
    wsService.broadcastPickerClose(triggerId);

    const chosen = tagIndex.getById(stickerId);
    if (chosen) {
      console.log(`[WA PICKER SELECTED] User chose sticker "${chosen.tag}" from picker overlay`);
      await this.sendStickerAndCleanUp(pending.msg, chosen);
    }
  }

  public handlePickerCancel(triggerId: string): void {
    const pending = this.pendingTriggers.get(triggerId);
    if (!pending) return;

    clearTimeout(pending.timer);
    this.pendingTriggers.delete(triggerId);
    wsService.broadcastPickerClose(triggerId);
    console.log(`[WA PICKER CANCELLED] User closed or timed out picker overlay`);
  }

  public async sendStickerDirect(params: {
    stickerId: string;
    chatJid?: string;
    chatTitle?: string;
    isSelfChat?: boolean;
    recentStanzaIds?: string[];
    quotedStanzaId?: string;
    quotedParticipant?: string;
    quotedFromMe?: boolean;
    quotedText?: string;
    quotedSender?: string;
    allowUnquoted?: boolean;
  }): Promise<QuoteLevel> {
    console.log(`[WA DIRECT SEND START] Dispatch request for sticker ${params.stickerId}:`, {
      chatJid: params.chatJid,
      chatTitle: params.chatTitle,
      isSelfChat: params.isSelfChat,
      recentStanzaIdsCount: params.recentStanzaIds?.length || 0,
      quotedStanzaId: params.quotedStanzaId,
    });

    if (!this.sock) {
      console.error(`[WA DIRECT SEND ERROR] WhatsApp companion socket is disconnected`);
      throw new Error("WhatsApp companion socket is not connected");
    }

    const sticker = tagIndex.getById(params.stickerId);
    if (!sticker) {
      console.error(`[WA DIRECT SEND ERROR] Sticker ${params.stickerId} not found in RAM index`);
      throw new Error(`Sticker not found: ${params.stickerId}`);
    }

    const stickerPath = path.join(this.stickersDir, sticker.file_path);
    if (!fs.existsSync(stickerPath)) {
      console.error(`[WA DIRECT SEND ERROR] Sticker file ${sticker.file_path} missing on disk`);
      throw new Error(`Sticker file missing from disk: ${sticker.file_path}`);
    }

    const targetJid = await this.resolveTarget(params, this.selfJid());

    const { quoted, level } = await this.buildQuote(targetJid, params, this.selfJid());
    if (params.quotedStanzaId && level === "none" && !params.allowUnquoted) {
      console.warn(`[WA DIRECT SEND] Reply to ${params.quotedStanzaId} can't be attached, asking the user`);
      throw new QuoteUnavailableError("Can't attach the reply to this message");
    }

    const stickerBuffer = await fs.promises.readFile(stickerPath);
    await this.sock.sendMessage(targetJid, { sticker: stickerBuffer }, quoted ? { quoted } : undefined);
    console.log(`[WA DIRECT SEND SUCCESS] Sent "${sticker.tag}" directly to ${targetJid} (quote: ${level})`);
    return level;
  }

  private selfJid(): string | null {
    const raw = this.sock?.user?.id || (this.sock as any)?.authState?.creds?.me?.id;
    if (!raw) return null;
    try {
      return jidNormalizedUser(raw);
    } catch {
      return raw.split(":")[0] + "@s.whatsapp.net";
    }
  }

  // Download a sticker message, store it and index it under the tag
  private async storeSticker(media: WAMessage, tag: string): Promise<StickerRecord> {
    const buffer = (await downloadMediaMessage(media, "buffer", {})) as Buffer;
    if (!buffer || buffer.length === 0) throw new Error("Empty media buffer received");

    const stickerId = uuidv4();
    const relativeFileName = `${stickerId}.webp`;
    const outputPath = path.join(this.stickersDir, relativeFileName);
    await fs.promises.writeFile(outputPath, buffer);
    const stats = await fs.promises.stat(outputPath);

    const record: StickerRecord = {
      id: stickerId,
      tag,
      file_path: relativeFileName,
      is_animated: (await mediaConverter.isAnimated(buffer)) ? 1 : 0,
      file_size: stats.size,
      created_at: Date.now(),
    };
    tagIndex.insert(record);
    wsService.broadcastToast({ status: "success", message: `Saved sticker as: ${tag}`, tag });
    return record;
  }

  // \save from WhatsApp Web: the extension never sends the text, it asks us to save the replied sticker
  public async saveQuotedSticker(params: {
    quotedStanzaId: string;
    tag?: string;
    chatJid?: string;
    chatTitle?: string;
    isSelfChat?: boolean;
    recentStanzaIds?: string[];
  }): Promise<StickerRecord> {
    if (!this.sock) throw new Error("WhatsApp isn't connected");

    const chatJid = await this.resolveTarget(params, this.selfJid());
    const stored = this.loadMessage(params.quotedStanzaId);
    if (!stored) throw new Error("This sticker isn't stored yet, so it can't be saved");
    if ((await this.canonicalJid(stored.key.remoteJid || "")) !== chatJid) {
      throw new Error("That sticker belongs to a different chat");
    }
    if (!stored.message?.stickerMessage) throw new Error("Reply to a sticker to save it");

    const tag = tagIndex.normalizeTag(params.tag?.trim() || tagIndex.getNextUntitledTag());
    console.log(`[WA SAVE] Saving ${params.quotedStanzaId} from ${chatJid} as "${tag}"`);
    return this.storeSticker(stored, tag);
  }

  // One ID per person: WhatsApp may know a contact by phone JID or by LID
  private async canonicalJid(jid: string): Promise<string> {
    if (!jid.endsWith("@lid")) return jid;
    try {
      const pn = await this.sock?.signalRepository.lidMapping.getPNForLID(jid);
      return pn ? jidNormalizedUser(pn) : jid;
    } catch {
      return jid;
    }
  }

  // Every signal from the page has to point at the same single chat, otherwise we don't send
  private async resolveTarget(
    params: { chatJid?: string; chatTitle?: string; isSelfChat?: boolean; recentStanzaIds?: string[] },
    selfJid: string | null
  ): Promise<string> {
    const candidates = new Map<string, string>(); // canonical jid -> where it came from
    const add = async (jid: string | null | undefined, source: string) => {
      if (jid) candidates.set(await this.canonicalJid(jid), source);
    };

    if (params.isSelfChat) await add(selfJid, "self chat");
    await add(params.chatJid, "page");
    for (const id of params.recentStanzaIds ?? []) await add(this.chatForMessageId(id), "messages on screen");

    const title = params.chatTitle?.toLowerCase().trim();
    if (title && !params.isSelfChat) {
      for (const [jid, name] of this.knownChats) {
        if (name.toLowerCase().trim() === title) await add(jid, `name "${name}"`);
      }
    }

    if (candidates.size === 1) {
      const [[jid, source]] = candidates;
      console.log(`[WA DIRECT SEND] Resolved ${jid} from ${source}`);
      return jid;
    }

    const found = [...candidates].map(([jid, source]) => `${jid} (${source})`).join(", ");
    console.error(`[WA DIRECT SEND ERROR] Chat for "${params.chatTitle}" is unclear: ${found || "no match"}`);
    throw new Error(
      candidates.size === 0
        ? "Can't tell which chat this is yet. Wait for a new message in it, then try again."
        : "This chat matches more than one contact or group, so nothing was sent."
    );
  }

  // Stored message gives an exact quote. Otherwise rebuild it from what the page shows,
  // except for someone else's group message where we don't know the sender
  private async buildQuote(
    chatJid: string,
    params: { quotedStanzaId?: string; quotedFromMe?: boolean; quotedText?: string; quotedSender?: string },
    selfJid: string | null
  ): Promise<{ quoted?: WAMessage; level: QuoteLevel }> {
    if (!params.quotedStanzaId) return { level: "none" };

    const stored = this.loadMessage(params.quotedStanzaId);
    if (stored) {
      if ((await this.canonicalJid(stored.key.remoteJid || "")) !== chatJid) {
        throw new Error("The message you're replying to belongs to a different chat");
      }
      return { quoted: stored, level: "full" };
    }

    const isGroup = chatJid.endsWith("@g.us");
    if (params.quotedText == null) return { level: "none" };

    let participant: string | undefined;
    if (isGroup) {
      participant = params.quotedFromMe
        ? selfJid ?? undefined
        : (await this.findGroupMember(chatJid, params.quotedSender || "")) ?? undefined;
      if (!participant) return { level: "none" };
    }

    const quoted = {
      key: {
        remoteJid: chatJid,
        id: params.quotedStanzaId,
        fromMe: Boolean(params.quotedFromMe),
        participant,
      },
      message: { conversation: params.quotedText },
    } as WAMessage;
    return { quoted, level: "text" };
  }

  // The sender's name as WhatsApp Web shows it must match exactly one member of the group
  private async findGroupMember(groupJid: string, senderName: string): Promise<string | null> {
    const wanted = senderName.replace(/^~\s*/, "").trim().toLowerCase();
    if (!wanted || !this.sock) return null;

    let entry = this.groupMembers.get(groupJid);
    if (!entry || Date.now() - entry.at > 5 * 60_000) {
      try {
        const meta = await this.sock.groupMetadata(groupJid);
        entry = { at: Date.now(), participants: meta.participants };
        this.groupMembers.set(groupJid, entry);
      } catch (err) {
        console.error(`[WA GROUP ERROR] Couldn't load members of ${groupJid}:`, err);
        return null;
      }
    }

    // Unsaved contacts show up as their phone number
    const digits = wanted.replace(/\D/g, "");
    const isPhone = /^\+?[\d\s()-]+$/.test(wanted) && digits.length >= 7;
    const userPart = (jid: string) => jid.split("@")[0].split(":")[0];

    const matches = entry.participants.filter((p) => {
      const ids = [p.id, p.lid, p.phoneNumber].filter((x): x is string => Boolean(x));
      if (isPhone) return ids.some((id) => userPart(id) === digits);
      const names = [...ids.map((id) => this.knownChats.get(id)), p.name, p.notify];
      return names.some((n) => n?.toLowerCase().trim() === wanted);
    });

    console.log(`[WA GROUP] "${senderName}" matched ${matches.length} member(s) in ${groupJid}`);
    return matches.length === 1 ? matches[0].id : null;
  }

  public async sendDirectSticker(chatJid: string, stickerId: string): Promise<QuoteLevel> {
    return this.sendStickerDirect({ stickerId, chatJid });
  }

  public async logout(): Promise<void> {
    if (this.sock) {
      await this.sock.logout();
      this.sock = null;
    }
    if (fs.existsSync(this.authDir)) {
      fs.rmSync(this.authDir, { recursive: true, force: true });
      fs.mkdirSync(this.authDir, { recursive: true });
    }
    wsService.broadcastStatus("disconnected", null);
  }
}

export const whatsAppService = new WhatsAppService();
