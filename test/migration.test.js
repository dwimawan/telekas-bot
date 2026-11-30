const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dateValue, timestampValue, normalize, summary } = require("../lib/migration-data");
test("Sheets dates and Jakarta timestamps preserve calendar and money", () => {
  assert.equal(dateValue(45292), "2024-01-01");
  assert.equal(dateValue("45292"), "2024-01-01");
  assert.equal(dateValue("31/12/2025"), "2025-12-31");
  assert.equal(timestampValue("01/01/2024 00:00:00"), "2023-12-31T17:00:00.000Z");
  assert.equal(timestampValue(45292), "2023-12-31T17:00:00.000Z");
  assert.throws(() => dateValue("31/02/2024"));
  assert.throws(() => dateValue("10-11-2024"));
  assert.throws(() => timestampValue("01/01/2024 25:00:00"));
  const row = [45292, "Pengeluaran", 1500, "Old Category", "Test", "Old Fund", "Manual", "owner", 45292];
  assert.equal(normalize(row).nominal, 1500);
  assert.throws(() => normalize([...row.slice(0, 2), "1.500", ...row.slice(3)]));
  assert.equal(summary([normalize(row), normalize(row)]).count, 2);
});
test("pagination follows actual page length beyond 1000 rows", async () => {
  process.env.SUPABASE_URL = "https://example.test";
  process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
  const original = global.fetch;
  const data = Array.from({ length: 2156 }, (_, id) => ({ id }));
  global.fetch = async url => {
    const offset = Number(new URL(url).searchParams.get("offset"));
    return new Response(JSON.stringify(data.slice(offset, offset + 300)));
  };
  try { assert.equal((await require("../lib/supabase").pages("transactions?select=*&order=id.asc")).length, 2156); }
  finally { global.fetch = original; }
});
test("Telegram retries use the same unique source and ignore duplicates", async () => {
  process.env.TRANSACTION_STORE = "supabase";
  process.env.TELEGRAM_TOKEN = "123:test";
  const original = global.fetch;
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return new Response("[]");
  };
  try {
    const repo = require("../lib/transactions");
    const transaction = { tanggalTransaksi: "01/01/2024", jenis: "Pengeluaran", nominal: 1000, kategori: "Test", keterangan: "Test", sof: "BRI", sumberData: "Teks Manual", createdBy: "owner" };
    const context = { updateId: 55, userId: 1, chatId: 1, messageId: 9, position: 0 };
    await repo.appendTransaction(transaction, context);
    await repo.appendTransaction(transaction, context);
    await repo.appendTransaction(transaction, { ...context, position: 1 });
    assert.deepEqual(calls[0].body, calls[1].body);
    assert.notEqual(calls[0].body.input_position, calls[2].body.input_position);
    assert.match(calls[0].options.headers.Prefer, /ignore-duplicates/);
    assert.equal(calls[0].options.headers.Authorization, undefined);
    await assert.rejects(repo.appendTransaction(transaction, {}));
  } finally { global.fetch = original; delete process.env.TRANSACTION_STORE; }
});
test("weekly reports include previous month and exclude future dates", () => {
  const OriginalDate = global.Date;
  global.Date = class extends OriginalDate {
    constructor(...args) { super(...(args.length ? args : ["2026-01-01T03:00:00Z"])); }
  };
  try {
    const reports = require("../lib/reports");
    const rows = ["28/12/2025", "29/12/2025", "31/12/2025", "01/01/2026", "02/01/2026"].map(tanggalTransaksi => ({ tanggalTransaksi, jenis: "Pengeluaran", nominal: 100 }));
    assert.equal(reports.getThisWeekTransactions(rows).length, 3);
    assert.equal(reports.computeDailyInsight(rows, 100).avgValue, 43);
    assert.equal(reports.formatDate(reports.getMonthRange().start), "25/12/2025");
    assert.equal(reports.formatDate(reports.getMonthRange().end), "24/01/2026");
    assert.deepEqual(reports.getLastN(rows, 2), [rows[4], rows[3]]);
  } finally { global.Date = OriginalDate; }
});
test("staged Sheets undo survives cold start and rejects mismatched users or shifted rows", async () => {
  delete process.env.TRANSACTION_STORE;
  process.env.TELEGRAM_TOKEN = "123:test";
  const sheets = require("../lib/sheets");
  const originalGet = sheets.getLastRow, originalDelete = sheets.deleteRow;
  let last = { rowNumber: 5, logicalRowCount: 100, createdBy: "owner", timestamp: "01/01/2024 12:00:00" };
  let deleted = 0;
  sheets.getLastRow = async () => last;
  sheets.deleteRow = async () => { deleted++; last = { ...last, rowNumber: 4, logicalRowCount: 99 }; };
  const context = { userId: 1, chatId: 1, senderName: "owner" };
  try {
    const preview = await require("../lib/transactions").createUndo(context);
    assert.ok(`undo_sheet:${preview.token}`.length <= 64);
    delete require.cache[require.resolve("../lib/transactions")];
    const repo = require("../lib/transactions");
    assert.equal(await repo.confirmUndo(preview.token, { ...context, userId: 2 }), false);
    assert.equal(await repo.confirmUndo(preview.token, context), true);
    assert.equal(await repo.confirmUndo(preview.token, context), false);
    assert.equal(deleted, 1);
  } finally { sheets.getLastRow = originalGet; sheets.deleteRow = originalDelete; }
});
