// api/webhook.js
// ─────────────────────────────────────────────────────────────────────────────
// Entry point utama — Vercel Serverless Function.
// URL: https://<your-app>.vercel.app/api/webhook
//
// Telegram mengirim POST request ke sini setiap ada pesan masuk.
// ─────────────────────────────────────────────────────────────────────────────

const { ALLOWED_CHAT_IDS } = require("../lib/config");
const {
  handleStart,
  handleHelp,
  handleUndo,
  handleCallbackQuery,
  handleTextMessage,
} = require("../lib/handlers");

/**
 * Vercel Serverless Function handler.
 * @param {import('@vercel/node').VercelRequest} req
 * @param {import('@vercel/node').VercelResponse} res
 */
async function handler(req, res) {
  // Vercel otomatis parse JSON body
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (process.env.TRANSACTION_STORE === "supabase" && !secret) return res.status(503).json({ error: "Webhook configuration unavailable" });
  if (secret) {
    const supplied = req.headers["x-telegram-bot-api-secret-token"] || "";
    const crypto = require("node:crypto");
    if (typeof supplied !== "string" || Buffer.byteLength(supplied) !== Buffer.byteLength(secret) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) return res.status(403).json({ error: "Forbidden" });
  }
  if (process.env.MIGRATION_PAUSED === "true") return res.status(503).json({ error: "Temporarily unavailable" });

  // Telegram selalu mengirim JSON, tapi jaga-jaga
  const update = req.body;

  if (!update) {
    return res.status(400).json({ error: "Empty body" });
  }

  try {
    await processUpdate(update);
  } catch (err) {
    // Supabase writes are idempotent, so failed processing can safely retry.
    console.error("[WEBHOOK] Unhandled error:", err);
    if (process.env.TRANSACTION_STORE === "supabase") return res.status(503).json({ error: "Processing failed; retry required" });
  }

  // Acknowledge only completed processing (legacy Sheets preserves its old ACK).
  return res.status(200).json({ ok: true });
}

/**
 * Routing utama berdasarkan tipe update dari Telegram.
 * @param {object} update - Telegram Update object
 */
async function processUpdate(update) {
  // ── Callback Query (tombol inline keyboard) ───────────────────────────────
  if (update.callback_query) {
    const { id, from, data, message } = update.callback_query;
    const chatId = message?.chat?.id;

    if (!isAllowed(chatId)) {
      console.warn(`[SECURITY] Blocked callback from chat_id: ${chatId}`);
      return;
    }

    await handleCallbackQuery(chatId, data, message?.message_id, { userId: from.id, chatId, updateId: update.update_id });
    return;
  }

  // ── Regular Message ───────────────────────────────────────────────────────
  if (!update.message) return;

  const { message } = update;
  const chatId = message.chat.id;
  const text = message.text || "";
  const username = message.from?.username || "";
  const senderName = username || message.from?.first_name || "Unknown";
  const context = { userId: message.from?.id, chatId, messageId: message.message_id, updateId: update.update_id, senderName };

  // ── FR-01: Security Whitelisting ──────────────────────────────────────────
  if (!isAllowed(chatId)) {
    console.warn(`[SECURITY] Blocked message from unauthorized chat_id: ${chatId}`);
    return;
  }

  // ── Command Routing ───────────────────────────────────────────────────────
  if (text.startsWith("/")) {
    const command = text.split(" ")[0].toLowerCase();

    switch (command) {
      case "/start":
        return handleStart(chatId);

      case "/help":
        return handleHelp(chatId);

      case "/undo":
        return handleUndo(chatId, context);

      default:
        return;
    }
  }

  // ── Text Message (Pencatatan Transaksi) ───────────────────────────────────
  if (text) {
    return handleTextMessage(chatId, text, senderName, context);
  }

  // ── Tipe pesan lain (foto, stiker, dll) — Fase 2 ─────────────────────────
  if (message.photo) {
    return;
  }
}

/**
 * Cek apakah chat ID diizinkan.
 * FR-01: Security Whitelisting
 * @param {number|string} chatId
 */
function isAllowed(chatId) {
  if (!ALLOWED_CHAT_IDS || ALLOWED_CHAT_IDS.length === 0) {
    console.error("[SECURITY] ALLOWED_CHAT_IDS is empty — blocking all requests");
    return false;
  }
  return ALLOWED_CHAT_IDS.includes(String(chatId));
}

// Export untuk Vercel + local server.js
module.exports = handler;
