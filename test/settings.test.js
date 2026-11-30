const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseTransaction, DEFAULT_SETTINGS } = require("../lib/parser");
const { loadSettings, normalizeSettings } = require("../lib/settings");
const reports = require("../lib/reports");

const custom = normalizeSettings({
  monthlyStartDay: 1,
  weekStartDay: "sunday",
  sources: ["Mandiri", "OVO"],
  defaultSource: "OVO",
  categories: [
    { name: "Hobi Saya", keywords: ["Lego", "", "  "] },
    { name: "Pemasukan", keywords: ["gaji"] },
    { name: "Other Category", keywords: [] },
  ],
});

test("parser uses configured sources, categories and keywords", () => {
  const known = parseTransaction("50k lego baru @mandiri", custom);
  assert.equal(known.sof, "Mandiri");
  assert.equal(known.kategori, "Hobi Saya");
  assert.equal(parseTransaction("50k sesuatu", custom).sof, "OVO");
  assert.equal(parseTransaction("50k sesuatu", custom).kategori, "Other Category");
  assert.equal(parseTransaction("50k sesuatu #hobisaya", custom).kategori, "Hobi Saya");
  // Alias for a category that no longer exists falls back to keyword matching.
  assert.equal(parseTransaction("50k lego #transport", custom).kategori, "Hobi Saya");
  assert.equal(parseTransaction("5jt gaji", custom).jenis, "Pemasukan");
});

test("default settings keep previous parsing behaviour", () => {
  const tx = parseTransaction("25k bensin motor @jago");
  assert.deepEqual([tx.kategori, tx.sof, tx.jenis], ["Transport", "Jago", "Pengeluaran"]);
  assert.equal(parseTransaction("10k apa saja").sof, "BRI");
  assert.equal(parseTransaction("10k x #makanan").kategori, "Food & Beverage");
  assert.equal(parseTransaction("10k x #roomproject").kategori, "Room Project");
});

test("invalid stored fields fall back to defaults", () => {
  const settings = normalizeSettings({ monthlyStartDay: 31, weekStartDay: "x", sources: [], categories: "no" });
  assert.equal(settings.monthlyStartDay, DEFAULT_SETTINGS.monthlyStartDay);
  assert.equal(settings.weekStartDay, "monday");
  assert.deepEqual(settings.sources, DEFAULT_SETTINGS.sources);
  assert.equal(settings.defaultSource, "BRI");
  assert.equal(settings.categories, DEFAULT_SETTINGS.categories);
});

test("period boundaries follow the configured start day and week start", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-02T05:00:00Z") }); // Wednesday
  assert.equal(reports.formatDate(reports.getWeekStart("monday")), "30/11/2026");
  assert.equal(reports.formatDate(reports.getWeekStart("sunday")), "29/11/2026");
  assert.equal(reports.formatDate(reports.getWeekStart("thursday")), "26/11/2026");
  assert.equal(reports.formatDate(reports.getMonthRange(1).start), "01/12/2026");
  assert.equal(reports.formatDate(reports.getMonthRange(1).end), "31/12/2026");
  assert.equal(reports.formatDate(reports.getMonthRange(10).start), "10/11/2026");
  assert.equal(reports.formatDate(reports.getMonthRange(10).end), "09/12/2026");
});

test("loadSettings: stored row, missing table, and real failures", async () => {
  const originalFetch = global.fetch;
  const saved = { ...process.env };
  Object.assign(process.env, { TRANSACTION_STORE: "supabase", SUPABASE_URL: "https://db.example.test", SUPABASE_SECRET_KEY: "sb_secret_test" });
  try {
    global.fetch = async () => new Response(JSON.stringify([{ data: { monthlyStartDay: 5 } }]));
    assert.equal((await loadSettings()).monthlyStartDay, 5);
    global.fetch = async () => new Response("{}", { status: 404 });
    assert.equal(await loadSettings(), DEFAULT_SETTINGS);
    global.fetch = async () => new Response("{}", { status: 503 });
    await assert.rejects(loadSettings());
  } finally {
    global.fetch = originalFetch;
    process.env = saved;
  }
});

test("typed sign and hashtag decide income before keywords and aliases", () => {
  const tagged = parseTransaction("5jt bonus #pemasukan");
  assert.deepEqual([tagged.jenis, tagged.kategori], ["Pemasukan", "Pemasukan"]);
  assert.equal(parseTransaction("-500k gaji tukang", custom).jenis, "Pengeluaran");
  const own = normalizeSettings({ categories: [{ name: "Groceries", keywords: [] }, { name: "Belanja", keywords: [] }] });
  assert.equal(parseTransaction("10k x #belanja", own).kategori, "Belanja");
});
