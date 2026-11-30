const { test } = require("node:test");
const assert = require("node:assert/strict");
process.env.TRANSACTION_STORE = "supabase";
process.env.TELEGRAM_TOKEN = "123:test";
process.env.ALLOWED_CHAT_IDS = "7";
process.env.TELEGRAM_WEBHOOK_SECRET = "test-secret";
process.env.SUPABASE_URL = "https://database.example.test";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
const webhook = require("../api/webhook");
async function invoke(update, secret = "test-secret") {
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await webhook({ method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: update }, response);
  return response;
}
const update = { update_id: 100, message: { message_id: 99, chat: { id: 7 }, from: { id: 7, username: "owner" }, text: "50000 makan siang" } };
test("webhook rejects wrong secret before accessing storage", async () => {
  assert.equal((await invoke(update, "wrong")).code, 403);
});
test("storage failures return retryable status and retries cannot duplicate writes", async () => {
  const original = global.fetch;
  const persisted = new Map();
  let unavailable = true;
  global.fetch = async (url, options) => {
    if (url.includes("api.telegram.org")) return new Response(JSON.stringify({ ok: true }));
    if (unavailable) return new Response("{}", { status: 503 });
    if (url.includes("app_settings")) return new Response("[]");
    const row = JSON.parse(options.body);
    const key = `${row.telegram_bot_id}:${row.telegram_update_id}:${row.input_position}`;
    const duplicate = persisted.has(key);
    if (!duplicate) persisted.set(key, row);
    return new Response(JSON.stringify(duplicate ? [] : [{ ...row, id: "test", recorded_at: new Date().toISOString() }]));
  };
  try {
    assert.equal((await invoke(update)).code, 503);
    assert.equal(persisted.size, 0);
    unavailable = false;
    assert.equal((await invoke(update)).code, 200);
    assert.equal((await invoke(update)).code, 200);
    assert.equal(persisted.size, 1);
    assert.equal([...persisted.values()][0].telegram_user_id, "7");
  } finally { global.fetch = original; }
});
test("notification failure after persistence retries without duplicating transaction", async () => {
  const original = global.fetch;
  const persisted = new Set();
  let failConfirmation = true;
  global.fetch = async (url, options) => {
    if (url.includes("app_settings")) return new Response("[]");
    const payload = JSON.parse(options.body);
    if (url.includes("api.telegram.org")) {
      if (failConfirmation && payload.text.includes("Transaksi Dicatat")) throw new Error("network failed");
      return new Response(JSON.stringify({ ok: true }));
    }
    const key = `${payload.telegram_update_id}:${payload.input_position}`;
    const exists = persisted.has(key); persisted.add(key);
    return new Response(JSON.stringify(exists ? [] : [{ ...payload, id: "test", recorded_at: new Date().toISOString() }]));
  };
  try {
    assert.equal((await invoke(update)).code, 503);
    assert.equal(persisted.size, 1);
    failConfirmation = false;
    assert.equal((await invoke(update)).code, 200);
    assert.equal(persisted.size, 1);
  } finally { global.fetch = original; }
});
test("batch preserves positions and partial writes across retry", async () => {
  const original = global.fetch;
  const persisted = new Set();
  let failSecond = true;
  const notifications = [];
  global.fetch = async (url, options) => {
    if (url.includes("app_settings")) return new Response("[]");
    const payload = JSON.parse(options.body);
    if (url.includes("api.telegram.org")) { notifications.push(payload.text); return new Response(JSON.stringify({ ok: true })); }
    if (payload.input_position === 2 && failSecond) return new Response("{}", { status: 503 });
    const key = `${payload.telegram_update_id}:${payload.input_position}`;
    const exists = persisted.has(key); persisted.add(key);
    return new Response(JSON.stringify(exists ? [] : [{ ...payload, id: "test", recorded_at: new Date().toISOString() }]));
  };
  const batch = { ...update, message: { ...update.message, text: "50000 makan siang\ntidak valid\n25000 kopi" } };
  try {
    assert.equal((await invoke(batch)).code, 503);
    assert.deepEqual([...persisted], ["100:0"]);
    assert.ok(notifications.some(text => text.includes("Penyimpanan gagal")));
    failSecond = false;
    assert.equal((await invoke(batch)).code, 200);
    assert.equal(persisted.size, 2);
  } finally { global.fetch = original; }
});
test("migration pause retains Telegram update through retryable status", async () => {
  process.env.MIGRATION_PAUSED = "true";
  try { assert.equal((await invoke(update)).code, 503); }
  finally { delete process.env.MIGRATION_PAUSED; }
});
