const { request, pages } = require("./supabase");
const { dateValue } = require("./migration-data");
const enabled = () => process.env.TRANSACTION_STORE === "supabase";
const botId = () => String(process.env.TELEGRAM_TOKEN || "").split(":")[0];
const crypto = require("node:crypto");
function legacySignature(payload, context) {
  return crypto.createHmac("sha256", process.env.TELEGRAM_TOKEN).update(`${context.userId}:${context.chatId}:`).update(payload).digest().subarray(0, 16);
}
function legacyFingerprint(last) {
  return crypto.createHash("sha256").update(JSON.stringify(last)).digest().subarray(0, 8);
}
function toBot(row) {
  const [y, m, d] = row.transaction_date.split("-");
  return { id: row.id, tanggalTransaksi: `${d}/${m}/${y}`, jenis: row.jenis, nominal: Number(row.nominal), kategori: row.kategori, keterangan: row.keterangan, sof: row.source, sumberData: row.sumber_data, createdBy: row.created_by, timestamp: `${require("./sheets").formatDate(new Date(row.recorded_at))} WIB` };
}
async function appendTransaction(transaction, context = {}) {
  if (!enabled()) return require("./sheets").appendTransaction(transaction);
  if (!Number.isSafeInteger(context.updateId) || !context.userId || !context.chatId || !Number.isSafeInteger(context.messageId)) throw new Error("Missing Telegram identity");
  const row = { transaction_date: dateValue(transaction.tanggalTransaksi), jenis: transaction.jenis, nominal: transaction.nominal, kategori: transaction.kategori, keterangan: transaction.keterangan, source: transaction.sof, sumber_data: transaction.sumberData, created_by: transaction.createdBy, telegram_user_id: String(context.userId), telegram_chat_id: String(context.chatId), telegram_message_id: context.messageId, telegram_update_id: context.updateId, telegram_bot_id: botId(), input_position: context.position || 0 };
  const rows = await request("transactions?on_conflict=telegram_bot_id,telegram_update_id,input_position", { method: "POST", body: row, prefer: "resolution=ignore-duplicates,return=representation" });
  return rows[0] ? toBot(rows[0]) : { duplicate: true };
}
async function getUserTransactions(senderName, context = {}) {
  if (!enabled()) return (await require("./sheets").getAllTransactions()).filter(r => r.createdBy === senderName);
  if (!context.userId) throw new Error("Missing Telegram user");
  const mappings = await request(`recorder_mappings?select=historical_name&telegram_user_id=eq.${encodeURIComponent(context.userId)}&confirmed_at=not.is.null`);
  const user = JSON.stringify(String(context.userId));
  const historical = mappings.map(m => JSON.stringify(m.historical_name)).join(",");
  const filter = historical ? `or=(telegram_user_id.eq.${user},and(telegram_user_id.is.null,created_by.in.(${historical})))` : `telegram_user_id=eq.${encodeURIComponent(context.userId)}`;
  const all = await pages(`transactions?select=*&deleted_at=is.null&${historical ? `or=${encodeURIComponent(filter.slice(3))}` : filter}&order=record_order.asc,id.asc`);
  return all.filter(r => String(r.telegram_user_id) === String(context.userId) || (!r.telegram_user_id && mappings.some(m => m.historical_name === r.created_by))).map(toBot);
}
async function createUndo(context) {
  if (!enabled()) {
    const last = await require("./sheets").getLastRow();
    if (!last || last.createdBy !== context.senderName) return null;
    const payload = Buffer.alloc(16);
    payload.writeUInt32BE(last.rowNumber, 0);
    payload.writeUInt32BE(Math.floor(Date.now() / 1000) + 600, 4);
    legacyFingerprint(last).copy(payload, 8);
    const token = Buffer.concat([payload, legacySignature(payload, context)]).toString("base64url");
    return { ...last, token, callback: "undo_sheet" };
  }
  const rows = await getUserTransactions("", context);
  const last = rows.at(-1);
  if (!last) return null;
  const [confirmation] = await request("undo_confirmations", { method: "POST", prefer: "return=representation", body: { transaction_id: last.id, telegram_user_id: String(context.userId), telegram_chat_id: String(context.chatId) } });
  return { ...last, token: confirmation.id };
}
async function confirmUndo(token, context) {
  if (!enabled()) {
    const decoded = Buffer.from(token, "base64url");
    if (decoded.length !== 32) return false;
    const payload = decoded.subarray(0, 16);
    if (!crypto.timingSafeEqual(decoded.subarray(16), legacySignature(payload, context)) || payload.readUInt32BE(4) <= Math.floor(Date.now() / 1000)) return false;
    const sheets = require("./sheets");
    const last = await sheets.getLastRow();
    if (!last || last.rowNumber !== payload.readUInt32BE(0) || !crypto.timingSafeEqual(payload.subarray(8), legacyFingerprint(last))) return false;
    await sheets.deleteRow(last.rowNumber);
    return true;
  }
  return request("rpc/confirm_transaction_undo", { method: "POST", body: { p_token: token, p_user: String(context.userId), p_chat: String(context.chatId) } });
}
module.exports = { appendTransaction, getUserTransactions, createUndo, confirmUndo, enabled };
