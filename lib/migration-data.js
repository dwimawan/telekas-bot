function calendar(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    throw new Error("Invalid calendar date");
  return date.toISOString().slice(0, 10);
}
function dateValue(value) {
  if (typeof value === "number" || /^\d+(\.\d+)?$/.test(String(value))) {
    const serial = Number(value);
    if (!Number.isFinite(serial) || serial < 1 || serial > 100000) throw new Error("Invalid date serial");
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000).toISOString().slice(0, 10);
  }
  const text = String(value);
  let m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: \d{2}:\d{2}:\d{2})?$/);
  if (m) return calendar(+m[3], +m[2], +m[1]);
  m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return calendar(+m[1], +m[2], +m[3]);
  throw new Error("Unsupported date format (expected DD/MM/YYYY or ISO)");
}
function timestampValue(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 1 || value > 100000) throw new Error("Invalid timestamp serial");
    return new Date(Date.UTC(1899, 11, 30) + Math.round(value * 86400000) - 25200000).toISOString();
  }
  const m = String(value).match(/^(\d{1,2}\/\d{1,2}\/\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
  if (m) {
    if (+m[2] > 23 || +m[3] > 59 || +m[4] > 59) throw new Error("Invalid timestamp time");
    return new Date(`${dateValue(m[1])}T${m[2]}:${m[3]}:${m[4]}+07:00`).toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(String(value))) {
    dateValue(String(value).slice(0, 10));
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  throw new Error("Unsupported timestamp format");
}
function normalize(row) {
  if (typeof row[2] !== "number" || !Number.isSafeInteger(row[2]) || row[2] < 0) throw new Error("Nominal must be a nonnegative safe integer from raw Sheets values");
  if (!["Pengeluaran", "Pemasukan"].includes(row[1])) throw new Error("Invalid transaction type");
  if (!row[7]) throw new Error("Missing recorder");
  return { transaction_date: dateValue(row[0]), jenis: row[1], nominal: row[2], kategori: String(row[3] ?? ""), keterangan: String(row[4] ?? ""), source: String(row[5] ?? ""), sumber_data: String(row[6] ?? ""), created_by: String(row[7]), recorded_at: timestampValue(row[8]) };
}
function summary(rows) {
  const result = { count: rows.length, total: 0, groups: {} };
  for (const row of rows) {
    result.total += Number(row.nominal);
    if (!Number.isSafeInteger(result.total)) throw new Error("Aggregate exceeds safe integer precision");
    for (const field of ["jenis", "created_by", "transaction_date", "kategori", "source"]) {
      const key = JSON.stringify([field, row[field]]);
      const group = result.groups[key] ||= { count: 0, total: 0 };
      group.count++; group.total += Number(row.nominal);
    }
  }
  result.groups = Object.fromEntries(Object.entries(result.groups).sort(([a], [b]) => a.localeCompare(b)));
  return result;
}
module.exports = { dateValue, timestampValue, normalize, summary };
