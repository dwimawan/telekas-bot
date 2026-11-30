// lib/handlers.js
// ─────────────────────────────────────────────────────────────────────────────
// Handler untuk setiap jenis pesan/command dari Telegram.
// Setiap handler menerima (chatId, message) dan mengembalikan Promise.
// ─────────────────────────────────────────────────────────────────────────────

const { sendMessage, sendMarkdown, escapeMarkdown } = require("./telegram");
const { appendTransaction, getUserTransactions, createUndo, confirmUndo, enabled } = require("./transactions");
const { parseTransaction, formatRupiah } = require("./parser");
const { loadSettings } = require("./settings");
const {
  getTodayTransactions,
  getThisWeekTransactions,
  getThisMonthTransactions,
  getLastMonthTransactions,
  getLastN,
  computeStats,
  generateReport,
  generateHistoryReport,
  computeDailyInsight,
  computeWeeklyInsight,
  computeMonthlyInsight,
  formatDate,
  getWeekStart,
  getMonthRange,
  nowWIB,
} = require("./reports");

// ── Command Handlers ──────────────────────────────────────────────────────────

/**
 * /start — Pesan sambutan
 */
async function handleStart(chatId) {
  const text =
    `👋 *Halo\\! Selamat datang di Tele\\-Finance Bot*\n\n` +
    `Bot ini membantu kamu mencatat keuangan pribadi langsung dari Telegram\\.\n\n` +
    `Ketuk /help untuk melihat cara penggunaan\\.`;

  return sendMarkdown(chatId, text);
}

/**
 * /help — Panduan penggunaan
 */
async function handleHelp(chatId) {
  const text =
    `📖 *Cara Penggunaan Bot*\n\n` +
    `*Format Pencatatan Transaksi:*\n` +
    `\`\\[nominal\\] \\[keterangan\\]\`\n\n` +
    `*Contoh Pengeluaran:*\n` +
    `• \`50000 makan siang warteg\`\n` +
    `• \`25k kopi di cafe\`\n` +
    `• \`1\\.5jt bayar kos bulan ini\`\n` +
    `• \`150k gojek ke bandara\`\n\n` +
    `*Contoh Pemasukan \\(awali dengan \\+\\):*\n` +
    `• \`\\+500k gaji freelance\`\n` +
    `• \`\\+2jt transfer dari klien\`\n\n` +
    `*Satuan yang didukung:*\n` +
    `• \`k\` / \`rb\` / \`ribu\` → ribuan\n` +
    `• \`jt\` / \`juta\` → jutaan\n` +
    `• Angka penuh: \`50000\`, \`1500000\`\n\n` +
    `*Perintah:*\n` +
    `• /start — Pesan sambutan\n` +
    `• /help — Panduan ini\n` +
    `• /undo — Hapus transaksi terakhir`;

  return sendMarkdown(chatId, text);
}

/**
 * /undo — Hapus transaksi terakhir
 */
async function handleUndo(chatId, context = {}) {
  try {
    await sendMessage(chatId, "🔍 Mengambil data transaksi terakhir...");

    const lastRow = await createUndo(context);

    if (!lastRow) {
      return sendMessage(chatId, "⚠️ Tidak ada transaksi yang bisa dihapus.");
    }

    const { jenis, nominal, kategori, keterangan, sof, createdBy, timestamp } = lastRow;

    // Tampilkan preview dan minta konfirmasi
    const preview =
      `⚠️ *Konfirmasi Hapus Transaksi*\n\n` +
      `📅 *Waktu:* ${escapeMarkdown(timestamp)}\n` +
      `💰 *Jenis:* ${escapeMarkdown(jenis)}\n` +
      `💵 *Nominal:* ${escapeMarkdown(formatRupiah(nominal))}\n` +
      `🏷️ *Kategori:* ${escapeMarkdown(kategori)}\n` +
      `📝 *Keterangan:* ${escapeMarkdown(keterangan)}\n` +
      `🏦 *Source:* ${escapeMarkdown(sof)}\n` +
      `👤 *By:* ${escapeMarkdown(createdBy)}\n\n` +
      `Ketuk tombol di bawah untuk konfirmasi\\.`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: "✅ Ya, Hapus", callback_data: `${lastRow.callback || "undo_v2"}:${lastRow.token}` },
          { text: "❌ Batal", callback_data: "undo_cancel" },
        ],
      ],
    };

    // return sendMarkdown(chatId, preview, { reply_markup: keyboard });
    return sendMessage(chatId, preview, {
      parse_mode: "MarkdownV2",
      reply_markup: keyboard
    });
  } catch (err) {
    console.error("[HANDLER] /undo error:", err);
    return sendMessage(chatId, "❌ Tidak dapat mengambil transaksi. Silakan coba /undo kembali.");
  }
}

/**
 * Callback query handler (untuk tombol inline keyboard)
 */
async function handleCallbackQuery(chatId, data = "", messageId, context = {}) {
  if (data === "undo_cancel") {
    return sendMessage(chatId, "👍 Oke, transaksi tidak dihapus.");
  }

  if (data.startsWith("undo_confirm:") || (enabled() && data.startsWith("undo_sheet:")) || (!enabled() && data.startsWith("undo_v2:"))) {
    return sendMessage(chatId, "⚠️ Tombol lama tidak berlaku. Jalankan /undo kembali.");
  }
  if ((enabled() && /^undo_v2:[0-9a-f-]{36}$/.test(data)) || (!enabled() && /^undo_sheet:[A-Za-z0-9_-]{43}$/.test(data))) {
    try {
      await sendMessage(chatId, "🗑️ Menghapus transaksi...");
      const deleted = await confirmUndo(data.slice(data.indexOf(":") + 1), context);
      if (!deleted) return sendMessage(chatId, "⚠️ Konfirmasi sudah digunakan, kedaluwarsa, atau bukan milik Anda. Jalankan /undo kembali.");
      return sendMessage(chatId, "✅ Transaksi berhasil dihapus!");
    } catch (err) {
      console.error("[HANDLER] undo_confirm error:", err);
      throw err;
    }
  }
}

/**
 * Handler pesan teks biasa (pencatatan transaksi).
 * Mendukung single-line dan multi-line (batch) input.
 */
async function handleTextMessage(chatId, text, senderName, context = {}) {
  if (!text || text.trim().length < 3) {
    return sendMessage(
      chatId,
      "⚠️ Pesan terlalu pendek. Ketuk /help untuk format pencatatan."
    );
  }

  const trimmed = text.trim().toLowerCase();

  // ── Keyword Monitoring ──────────────────────────────────────────────────
  if (trimmed === "hari ini") return handleHarian(chatId, senderName, context);
  if (trimmed === "minggu ini") return handleMingguan(chatId, senderName, context);
  if (trimmed === "bulan ini") return handleBulanan(chatId, senderName, context);
  if (trimmed === "riwayat") return handleRiwayat(chatId, senderName, context);

  // ── Multi-baris / Single-line ────────────────────────────────────────────
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);

  if (lines.length > 1) {
    return handleBatchMessage(chatId, lines, senderName, context);
  }

  return handleSingleLine(chatId, text.trim(), senderName, context);
}

/**
 * Muat pengaturan untuk pencatatan. Gagal = jangan catat dengan nilai default,
 * lempar error supaya Telegram mengirim ulang.
 */
async function loadSettingsForWrite(chatId) {
  try {
    return await loadSettings();
  } catch (err) {
    console.error("[HANDLER] loadSettings error:", err);
    await sendMessage(chatId, "❌ Pencatatan belum dapat dikonfirmasi. Permintaan akan dicoba ulang otomatis.").catch(() => {});
    throw err;
  }
}

/**
 * Proses satu baris transaksi (single-line).
 */
async function handleSingleLine(chatId, text, senderName, context) {
  const parsed = parseTransaction(text, await loadSettingsForWrite(chatId));

  if (!parsed) {
    return sendMessage(
      chatId,
      `❓ Format tidak dikenali.\n\nContoh: \`50000 makan siang\` atau \`25k kopi\`\n\nKetuk /help untuk panduan lengkap.`,
      { parse_mode: "Markdown" }
    );
  }

  try {
    await sendMessage(chatId, "💾 Menyimpan transaksi...");

    await appendTransaction({
      ...parsed,
      sumberData: "Teks Manual",
      createdBy: senderName || "",
    }, context);

    const emoji = parsed.jenis === "Pemasukan" ? "💚" : "🔴";
    const jenisLabel = parsed.jenis === "Pemasukan" ? "Pemasukan" : "Pengeluaran";

    const confirmation =
      `${emoji} *Transaksi Dicatat\\!*\n\n` +
      `💵 *${escapeMarkdown(jenisLabel)}:* ${escapeMarkdown(formatRupiah(parsed.nominal))}\n` +
      `🏷️ *Kategori:* ${escapeMarkdown(parsed.kategori)}\n` +
      `📝 *Keterangan:* ${escapeMarkdown(parsed.keterangan)}\n` +
      `🏦 *Source:* ${escapeMarkdown(parsed.sof)}\n` +
      `👤 *By:* ${escapeMarkdown(senderName || "")}\n` +
      `📅 *Tanggal:* ${escapeMarkdown(parsed.tanggalTransaksi)}\n\n` +
      `_Salah input\\? Gunakan /undo_`;

    return sendMarkdown(chatId, confirmation);
  } catch (err) {
    console.error("[HANDLER] appendTransaction error:", err);
    await sendMessage(chatId, "❌ Pencatatan belum dapat dikonfirmasi. Permintaan akan dicoba ulang otomatis.").catch(() => {});
    throw err;
  }
}

/**
 * Proses batch multi-baris: setiap baris = satu transaksi.
 * Mengumpulkan hasil sukses/gagal lalu membalas dengan ringkasan.
 */
async function handleBatchMessage(chatId, lines, senderName, context) {
  await sendMessage(chatId, `💾 Memproses ${lines.length} transaksi...`);

  const settings = await loadSettingsForWrite(chatId);
  const results = [];
  let total = 0;

  let storageFailure = false;
  for (const [position, line] of lines.entries()) {
    const parsed = parseTransaction(line, settings);

    if (!parsed) {
      results.push({ success: false, line });
      continue;
    }

    try {
      await appendTransaction({
        ...parsed,
        sumberData: "Teks Manual",
        createdBy: senderName || "",
      }, { ...context, position });

      results.push({ success: true, ...parsed });
      total += parsed.nominal;
    } catch (err) {
      console.error("[HANDLER] batch append error:", err);
      storageFailure = true;
      results.push({ success: false, line, error: "Penyimpanan gagal; akan dicoba ulang" });
    }
  }

  // Bangun pesan ringkasan
  const successCount = results.filter((r) => r.success).length;
  const failCount = results.length - successCount;

  if (successCount === 0) {
    if (storageFailure) {
      await sendMessage(chatId, "❌ Penyimpanan belum berhasil. Transaksi akan dicoba ulang otomatis.");
      throw new Error("Batch storage failed; retry required");
    }
    return sendMessage(
      chatId,
      `❓ Tidak ada baris yang berhasil diproses.\n\nContoh: \`50000 makan siang\` atau \`25k kopi\`\n\nKetuk /help untuk panduan lengkap.`,
      { parse_mode: "Markdown" }
    );
  }

  let summary = `📊 *Batch Tercatat:* ${successCount} transaksi`;
  if (failCount > 0) {
    summary += ` \\(${failCount} gagal\\)`;
  }
  summary += `\n\n`;

  for (const r of results) {
    if (r.success) {
      const label = r.jenis === "Pemasukan" ? "💚" : "🔴";
      summary += `${label} ${escapeMarkdown(r.keterangan || "(tanpa keterangan)")} — ${escapeMarkdown(formatRupiah(r.nominal))} \\(${escapeMarkdown(r.kategori)}\\) @${escapeMarkdown(r.sof)} by ${escapeMarkdown(senderName || "")}\n`;
    } else {
      summary += `⚠️ _${escapeMarkdown(r.line)}_ — ${escapeMarkdown(r.error || "format tidak dikenali")}\n`;
    }
  }

  summary += `\n💰 *Total:* ${escapeMarkdown(formatRupiah(total))}`;

  if (failCount === 0) {
    summary += `\n\n_Salah input\\? Gunakan /undo_`;
  }

  const notification = await sendMarkdown(chatId, summary);
  if (storageFailure) throw new Error("Batch storage failed; retry required");
  return notification;
}

// ── Monitoring Handlers ──────────────────────────────────────────────────────

async function handleHarian(chatId, senderName, context) {
  try {
    await sendMessage(chatId, "🔍 Mengambil laporan harian...");

    const userRows = await getUserTransactions(senderName, context);
    const today = getTodayTransactions(userRows);
    const stats = computeStats(today, 1);

    const insight = computeDailyInsight(userRows, stats.total);
    const report = generateReport(stats, "Hari Ini", insight);

    return sendMarkdown(chatId, report);
  } catch (err) {
    console.error("[HANDLER] hari ini error:", err);
    return sendMessage(chatId, "❌ Gagal membuat laporan. Silakan coba kembali.");
  }
}

async function handleMingguan(chatId, senderName, context) {
  try {
    await sendMessage(chatId, "🔍 Mengambil laporan mingguan...");

    const { weekStartDay } = await loadSettings();
    const userRows = await getUserTransactions(senderName, context);
    const thisWeek = getThisWeekTransactions(userRows, weekStartDay);

    const weekStart = getWeekStart(weekStartDay);
    const today = nowWIB();
    const diffDays = Math.max(1, Math.ceil((today.getTime() - weekStart.getTime()) / (1000 * 60 * 60 * 24)) + 1);

    const stats = computeStats(thisWeek, diffDays);
    const insight = computeWeeklyInsight(userRows, stats.total, weekStartDay);

    const label = `${formatDate(weekStart)} - ${formatDate(today)}`;
    const report = generateReport(stats, `Minggu Ini (${label})`, insight);

    return sendMarkdown(chatId, report);
  } catch (err) {
    console.error("[HANDLER] minggu ini error:", err);
    return sendMessage(chatId, "❌ Gagal membuat laporan. Silakan coba kembali.");
  }
}

async function handleBulanan(chatId, senderName, context) {
  try {
    await sendMessage(chatId, "🔍 Mengambil laporan bulanan...");

    const { monthlyStartDay } = await loadSettings();
    const userRows = await getUserTransactions(senderName, context);
    const thisMonth = getThisMonthTransactions(userRows, monthlyStartDay);
    const lastMonth = getLastMonthTransactions(userRows, monthlyStartDay);

    const { start, end } = getMonthRange(monthlyStartDay);
    const diffDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1);

    const stats = computeStats(thisMonth, diffDays);

    let insight = null;
    const monthlyInsight = computeMonthlyInsight(lastMonth, stats.total);
    if (monthlyInsight) {
      insight = {
        avgLabel: "Bulan lalu",
        avgValue: monthlyInsight.lastMonthTotal,
        currentTotal: monthlyInsight.thisMonthTotal,
        pctDiff: monthlyInsight.pctDiff,
        isHigher: monthlyInsight.isHigher,
      };
    }

    const label = `${formatDate(start)} - ${formatDate(end)}`;
    const report = generateReport(stats, `Bulan Ini (${label})`, insight);

    return sendMarkdown(chatId, report);
  } catch (err) {
    console.error("[HANDLER] bulan ini error:", err);
    return sendMessage(chatId, "❌ Gagal membuat laporan. Silakan coba kembali.");
  }
}

async function handleRiwayat(chatId, senderName, context) {
  try {
    await sendMessage(chatId, "🔍 Mengambil riwayat transaksi...");

    const userRows = await getUserTransactions(senderName, context);
    const last5 = getLastN(userRows, 5);
    const report = generateHistoryReport(last5);

    return sendMarkdown(chatId, report);
  } catch (err) {
    console.error("[HANDLER] riwayat error:", err);
    return sendMessage(chatId, "❌ Gagal mengambil riwayat. Silakan coba kembali.");
  }
}

module.exports = {
  handleStart,
  handleHelp,
  handleUndo,
  handleCallbackQuery,
  handleTextMessage,
};
