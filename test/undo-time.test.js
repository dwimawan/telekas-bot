const { test } = require("node:test");
const assert = require("node:assert/strict");
process.env.TRANSACTION_STORE = "supabase";
process.env.TELEGRAM_TOKEN = "123:test";
process.env.SUPABASE_URL = "https://database.example.test";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
const { getUserTransactions } = require("../lib/transactions");

test("stored UTC timestamps are shown in WIB, including across midnight", async (t) => {
  const row = (recorded_at) => ({ id: recorded_at, transaction_date: "2026-12-01", nominal: "1000", telegram_user_id: "7", recorded_at });
  const stored = [row("2026-11-30T18:14:29.734979+00:00"), row("2026-12-31T17:00:00+00:00")];
  let served = false;
  t.mock.method(global, "fetch", async (url) => {
    if (String(url).includes("recorder_mappings")) return new Response("[]");
    const page = served ? [] : stored;
    served = true;
    return new Response(JSON.stringify(page));
  });
  const rows = await getUserTransactions("", { userId: 7 });
  assert.deepEqual(rows.map((r) => r.timestamp), ["01/12/2026 01:14:29 WIB", "01/01/2027 00:00:00 WIB"]);
});
