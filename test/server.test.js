const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");

// Vercel serves server.js, so its request adapter must forward headers.
test("server forwards the webhook secret header to the handler", async (t) => {
  const port = 39000 + (process.pid % 1000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.join(__dirname, ".."),
    env: { ...process.env, PORT: String(port), TELEGRAM_TOKEN: "123:test", ALLOWED_CHAT_IDS: "7", TRANSACTION_STORE: "supabase", TELEGRAM_WEBHOOK_SECRET: "test-secret", MIGRATION_PAUSED: "true" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", () => reject(new Error("server exited")));
  });
  const post = (secret) => fetch(`http://127.0.0.1:${port}/api/webhook`, { method: "POST", headers: { "x-telegram-bot-api-secret-token": secret }, body: "{}" });
  assert.equal((await post("wrong")).status, 403);
  assert.equal((await post("test-secret")).status, 503);
});
