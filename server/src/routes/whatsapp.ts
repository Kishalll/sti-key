import { Router, Request, Response } from "express";
import { whatsAppService, QuoteUnavailableError } from "../services/WhatsAppService.js";
import { wsService } from "../ws/WebSocketService.js";

const router = Router();

// GET /api/whatsapp/status
router.get("/status", (_req: Request, res: Response) => {
  res.json(wsService.getStatus());
});

// POST /api/whatsapp/connect
router.post("/connect", async (_req: Request, res: Response) => {
  await whatsAppService.connect();
  res.json({ success: true });
});

// POST /api/whatsapp/send-direct
router.post("/send-direct", async (req: Request, res: Response) => {
  const {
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
  } = req.body;
  if (!stickerId) {
    res.status(400).json({ error: "Missing stickerId" });
    return;
  }

  try {
    const quote = await whatsAppService.sendStickerDirect({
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
    });
    res.json({ success: true, quote });
  } catch (err: any) {
    if (err instanceof QuoteUnavailableError) {
      res.status(409).json({ needsConfirm: true, error: err.message });
      return;
    }
    res.status(500).json({ error: err.message || "Failed to send sticker directly" });
  }
});

// POST /api/whatsapp/save-quoted
router.post("/save-quoted", async (req: Request, res: Response) => {
  const { quotedStanzaId, tag, chatJid, chatTitle, isSelfChat, recentStanzaIds } = req.body;
  if (!quotedStanzaId) {
    res.status(400).json({ error: "Reply to a sticker to save it" });
    return;
  }
  try {
    const record = await whatsAppService.saveQuotedSticker({
      quotedStanzaId,
      tag,
      chatJid,
      chatTitle,
      isSelfChat,
      recentStanzaIds,
    });
    res.json({ success: true, sticker: record });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Couldn't save the sticker" });
  }
});

// POST /api/whatsapp/send-sticker (legacy direct send alias)
router.post("/send-sticker", async (req: Request, res: Response) => {
  const { chatJid, stickerId } = req.body;
  if (!chatJid || !stickerId) {
    res.status(400).json({ error: "Missing chatJid or stickerId" });
    return;
  }

  try {
    await whatsAppService.sendDirectSticker(chatJid, stickerId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to send sticker" });
  }
});

// POST /api/whatsapp/logout
router.post("/logout", async (_req: Request, res: Response) => {
  await whatsAppService.logout();
  res.json({ success: true });
});

export default router;
