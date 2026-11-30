// lib/settings.js
// ─────────────────────────────────────────────────────────────────────────────
// Pengaturan bersama (tabel app_settings, satu baris), diubah dari dashboard.
// Dibaca setiap kali dibutuhkan supaya perubahan langsung berlaku.
// ─────────────────────────────────────────────────────────────────────────────

const { DEFAULT_SETTINGS } = require("./parser");
const { request } = require("./supabase");
const { enabled } = require("./transactions");

const WEEK_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

const strings = (list) =>
  (Array.isArray(list) ? list : []).filter((v) => typeof v === "string").map((v) => v.trim()).filter(Boolean);

// Baris database bisa saja diedit manual: field yang tidak valid kembali ke default.
// Kata kunci kosong wajib dibuang karena akan cocok dengan semua teks.
function normalizeSettings(raw) {
  const day = raw?.monthlyStartDay;
  let sources = strings(raw?.sources);
  if (!sources.length) sources = DEFAULT_SETTINGS.sources;
  let categories = (Array.isArray(raw?.categories) ? raw.categories : [])
    .filter((c) => typeof c?.name === "string" && c.name.trim())
    .map((c) => ({ name: c.name.trim(), keywords: strings(c.keywords).map((k) => k.toLowerCase()) }));
  if (!categories.length) categories = DEFAULT_SETTINGS.categories;

  return {
    monthlyStartDay: Number.isInteger(day) && day >= 1 && day <= 28 ? day : DEFAULT_SETTINGS.monthlyStartDay,
    weekStartDay: WEEK_DAYS.includes(raw?.weekStartDay) ? raw.weekStartDay : DEFAULT_SETTINGS.weekStartDay,
    sources,
    defaultSource: sources.includes(raw?.defaultSource) ? raw.defaultSource : sources[0],
    categories,
  };
}

async function loadSettings() {
  if (!enabled()) return DEFAULT_SETTINGS;
  let rows;
  try {
    rows = await request("app_settings?select=data&limit=1");
  } catch (err) {
    // Tabel belum dibuat (migrasi belum dijalankan).
    if (err.status === 404) return DEFAULT_SETTINGS;
    throw err;
  }
  return rows?.[0] ? normalizeSettings(rows[0].data) : DEFAULT_SETTINGS;
}

module.exports = { loadSettings, normalizeSettings };
