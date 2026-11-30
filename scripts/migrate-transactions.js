#!/usr/bin/env node
require("dotenv").config();
const fs = require("node:fs");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const { normalize, summary } = require("../lib/migration-data");
const { request, pages } = require("../lib/supabase");
const { getAccessToken } = require("../lib/sheets");
async function snapshot(file) {
  const token = await getAccessToken();
  const id = process.env.SPREADSHEET_ID;
  const name = process.env.SHEET_NAME || "Transaksi";
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${id}`;
  async function get(path) {
    const response = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`Snapshot request failed (${response.status})`);
    return response.json();
  }
  const metadata = await get("?fields=properties,sheets.properties");
  if (metadata.properties.timeZone !== "Asia/Jakarta") throw new Error("Unexpected spreadsheet timezone");
  const range = encodeURIComponent(`'${name.replace(/'/g, "''")}'!A:I`);
  const raw = await get(`/values/${range}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  const formatted = await get(`/values/${range}?valueRenderOption=FORMATTED_VALUE`);
  const check = await get(`/values/${range}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`);
  assert.deepEqual(raw.values, check.values, "Sheet changed during snapshot; pause writes and retry");
  fs.writeFileSync(file, JSON.stringify({ spreadsheetId: id, sheetName: name, capturedAt: new Date().toISOString(), batch: crypto.randomUUID(), metadata, raw: raw.values, formatted: formatted.values }, null, 2), { flag: "wx", mode: 0o600 });
}
function validate(data) {
  const rows = [], errors = [];
  data.raw.slice(1).forEach((raw, index) => {
    if (!raw.some(v => v !== "" && v != null)) return;
    try { rows.push({ ...normalize(raw), spreadsheet_id: data.spreadsheetId, sheet_name: data.sheetName, source_row: index + 2, import_batch: data.batch, imported_at: data.capturedAt, raw_values: raw }); }
    catch (error) { errors.push({ row: index + 2, reason: error.message }); }
  });
  if (errors.length) throw new Error(JSON.stringify(errors));
  return rows;
}
async function main() {
  const [command, file] = process.argv.slice(2);
  if (!file || !["snapshot", "dry-run", "import", "reconcile", "export"].includes(command)) throw new Error("Usage: node scripts/migrate-transactions.js snapshot|dry-run|import|reconcile|export FILE");
  if (command === "snapshot") return snapshot(file);
  if (command === "export") {
    const rows = await pages("transactions?select=*&order=record_order.asc,id.asc");
    fs.writeFileSync(file, JSON.stringify(rows, null, 2), { flag: "wx", mode: 0o600 }); return;
  }
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const rows = validate(data);
  const report = summary(rows);
  fs.writeFileSync(`${file}.summary.json`, JSON.stringify(report, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ count: report.count, total: report.total, report: `${file}.summary.json` }));
  if (command === "dry-run") return;
  const path = `transactions?select=*&spreadsheet_id=eq.${encodeURIComponent(data.spreadsheetId)}&sheet_name=eq.${encodeURIComponent(data.sheetName)}&order=source_row.asc`;
  const existing = await pages(path);
  for (const old of existing) {
    const row = rows.find(r => r.source_row === old.source_row);
    if (!row || JSON.stringify(old.raw_values) !== JSON.stringify(row.raw_values)) throw new Error(`Source row ${old.source_row} changed; refuse unsafe incremental import`);
  }
  if (command === "import") {
    for (let i = 0; i < rows.length; i += 200) await request("transactions?on_conflict=spreadsheet_id,sheet_name,source_row", { method: "POST", body: rows.slice(i, i + 200), prefer: "resolution=ignore-duplicates" });
  }
  const stored = await pages(path);
  assert.deepEqual(summary(stored), summary(rows), "Reconciliation failed");
  assert.equal(stored.length, rows.length);
  stored.forEach((r, i) => {
    for (const field of Object.keys(normalize(rows[i].raw_values))) {
      if (field === "recorded_at") assert.equal(new Date(r[field]).getTime(), new Date(rows[i][field]).getTime());
      else assert.equal(String(r[field]), String(rows[i][field]), `Row ${r.source_row} ${field}`);
    }
    assert.deepEqual(r.raw_values, rows[i].raw_values);
    assert.equal(r.deleted_at, null);
  });
  console.log("Reconciliation passed: every row and all grouped totals match.");
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { validate };
