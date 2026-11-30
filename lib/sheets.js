// lib/sheets.js
// ─────────────────────────────────────────────────────────────────────────────
// Google Sheets helper via Sheets REST API v4.
// Auth menggunakan Service Account + JWT (tanpa library tambahan).
// ─────────────────────────────────────────────────────────────────────────────

const { SPREADSHEET_ID, SHEET_NAME, GOOGLE_SERVICE_ACCOUNT_JSON } = require("./config");

// ── JWT Utilities ─────────────────────────────────────────────────────────────

/**
 * Encode string ke Base64URL (untuk JWT).
 */
function base64url(str) {
  return Buffer.from(str)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

/**
 * Buat dan tanda-tangani JWT untuk Google OAuth2 service account.
 * Menggunakan Node.js built-in `crypto` — zero dependencies.
 */
async function createJWT(serviceAccount) {
  const crypto = require("crypto");

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    })
  );

  const signingInput = `${header}.${claim}`;

  // Private key dari service account JSON
  const privateKey = crypto.createPrivateKey(serviceAccount.private_key);
  const sign = crypto.createSign("RSA-SHA256");
  sign.update(signingInput);
  const signature = sign.sign(privateKey, "base64");
  const signatureUrl = signature
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");

  return `${signingInput}.${signatureUrl}`;
}

/**
 * Tukar JWT dengan access token Google OAuth2.
 * Token berlaku 1 jam. Untuk skala personal ini cukup — token di-generate
 * fresh tiap request (GAS juga melakukan hal yang sama secara internal).
 */
async function getAccessToken() {
  const serviceAccount = JSON.parse(GOOGLE_SERVICE_ACCOUNT_JSON);
  const jwt = await createJWT(serviceAccount);

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  const data = await res.json();

  if (!data.access_token) {
    throw new Error(`[SHEETS] Failed to get access token: ${JSON.stringify(data)}`);
  }

  return data.access_token;
}

// ── Sheets Operations ─────────────────────────────────────────────────────────

/**
 * Format tanggal ke string lokal Indonesia.
 * Format hasil: dd/mm/YYYY HH:mm:ss
 * @param {Date} date
 */
function formatDate(date) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return `${values.day}/${values.month}/${values.year} ${values.hour}:${values.minute}:${values.second}`;
}

/**
 * Append satu baris transaksi ke Google Sheets.
 * Struktur kolom:
 * A: Tanggal Transaksi | B: Jenis | C: Nominal | D: Kategori |
 * E: Keterangan        | F: Source | G: Sumber Data | H: Created By | I: Timestamp
 *
 * @param {object} transaction
 * @param {string} transaction.tanggalTransaksi - Tanggal aktual transaksi
 * @param {string} transaction.jenis            - "Pengeluaran" | "Pemasukan"
 * @param {number} transaction.nominal          - Angka murni
 * @param {string} transaction.kategori         - Kategori transaksi
 * @param {string} transaction.keterangan       - Deskripsi detail
 * @param {string} transaction.sof              - Source of Fund (BRI, Jago, dll)
 * @param {string} transaction.sumberData       - "Teks Manual" | "Foto Struk"
 * @param {string} transaction.createdBy        - Username Telegram penginput
 */
async function appendTransaction(transaction) {
  const token = await getAccessToken();
  const now = new Date();
  const timestamp = formatDate(now);

  const row = [
    transaction.tanggalTransaksi || timestamp,
    transaction.jenis || "Pengeluaran",
    transaction.nominal,
    transaction.kategori || "Other Category",
    transaction.keterangan || "",
    transaction.sof || "BRI",
    transaction.sumberData || "Teks Manual",
    transaction.createdBy || "",
    timestamp,
  ];

  const range = encodeURIComponent(`${SHEET_NAME}!A:I`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values: [row] }),
  });

  const data = await res.json();

  if (data.error) {
    throw new Error(`[SHEETS] Append failed: ${JSON.stringify(data.error)}`);
  }

  // Kembalikan info baris yang baru ditambahkan (untuk keperluan /undo)
  const updatedRange = data.updates?.updatedRange || "";
  const match = updatedRange.match(/(\d+)$/);
  const rowNumber = match ? parseInt(match[1]) : null;

  return { rowNumber, timestamp };
}

/**
 * Hapus baris terakhir (untuk fitur /undo).
 * Menggunakan batchUpdate untuk delete dimension.
 * @param {number} rowNumber - Nomor baris (1-indexed, header di baris 1)
 */
async function deleteRow(rowNumber) {
  if (!rowNumber || rowNumber <= 1) {
    throw new Error("Invalid row number for deletion");
  }

  const token = await getAccessToken();

  // Perlu sheet ID (bukan spreadsheet ID) untuk batchUpdate
  // Ambil dulu metadata sheet
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const meta = await metaRes.json();

  const sheet = meta.sheets?.find(
    (s) => s.properties.title === SHEET_NAME
  );

  if (!sheet) {
    throw new Error(`Sheet "${SHEET_NAME}" tidak ditemukan`);
  }

  const sheetId = sheet.properties.sheetId;
  const zeroIndexRow = rowNumber - 1; // API pakai 0-index

  // Safety: gunakan logical row count dari grid properties
  // (deleteDimension bekerja pada seluruh grid, bukan hanya baris terisi)
  const logicalRowCount = sheet.properties.gridProperties?.rowCount;
  if (logicalRowCount && zeroIndexRow >= logicalRowCount) {
    throw new Error(
      `[SHEETS] Row ${rowNumber} out of bounds (sheet has ${logicalRowCount} logical rows)`
    );
  }

  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId,
                dimension: "ROWS",
                startIndex: zeroIndexRow,
                endIndex: zeroIndexRow + 1,
              },
            },
          },
        ],
      }),
    }
  );

  const data = await res.json();

  if (data.error) {
    throw new Error(`[SHEETS] Delete row failed: ${JSON.stringify(data.error)}`);
  }

  return true;
}

/**
 * Ambil baris terakhir dari sheet (untuk preview sebelum /undo).
 */
async function getLastRow() {
  const token = await getAccessToken();

  // Fetch metadata rowCount untuk dapat angka akurat, bukan dari values.length
  // yang bisa tidak sinkron jika ada baris kosong di tengah.
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}?fields=sheets.properties.gridProperties.rowCount,sheets.properties.title`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const meta = await metaRes.json();
  const sheetMeta = meta.sheets?.find(
    (s) => s.properties.title === SHEET_NAME
  );
  if (!sheetMeta) {
    throw new Error(`Sheet "${SHEET_NAME}" tidak ditemukan`);
  }
  const logicalRowCount = sheetMeta.properties.gridProperties.rowCount;

  // Fetch hanya kolom A untuk hitung baris terisi secara akurat
  const rangeA = encodeURIComponent(`${SHEET_NAME}!A:A`);
  const resA = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${rangeA}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const dataA = await resA.json();

  if (dataA.error) {
    throw new Error(`[SHEETS] Get rows failed: ${JSON.stringify(dataA.error)}`);
  }

  const colA = dataA.values || [];
  const lastFilledRow = colA.length; // 1-indexed, header di baris 1, last data = colA.length

  if (lastFilledRow <= 1) return null; // Hanya header, tidak ada data

  // Fetch baris terakhir yang terisi dengan range tegas (hanya baris itu)
  const lastRowRange = encodeURIComponent(`${SHEET_NAME}!A${lastFilledRow}:I${lastFilledRow}`);
  const resRow = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${lastRowRange}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const dataRow = await resRow.json();

  if (dataRow.error) {
    throw new Error(`[SHEETS] Get last row failed: ${JSON.stringify(dataRow.error)}`);
  }

  const lastRow = (dataRow.values || [])[0] || [];

  return {
    rowNumber: lastFilledRow,
    logicalRowCount,
    tanggalTransaksi: lastRow[0] || "",
    jenis: lastRow[1] || "Pengeluaran",
    nominal: parseNominalSafe(lastRow[2]),
    kategori: lastRow[3] || "Other Category",
    keterangan: lastRow[4] || "",
    sof: lastRow[5] || "BRI",
    sumberData: lastRow[6] || "Teks Manual",
    createdBy: lastRow[7] || "",
    timestamp: lastRow[8] || "",
  };
}

/**
 * Parse nominal dari string yang mungkin berformat rupiah ("Rp 7.000") atau
 * plain number ("7000"). Hapus semua karakter non-digit kecuali tanda minus.
 */
function parseNominalSafe(val) {
  if (val === undefined || val === null || val === "") return 0;
  const str = String(val);
  // Hapus semua karakter selain digit dan minus
  const cleaned = str.replace(/[^\d-]/g, "");
  const num = parseInt(cleaned, 10);
  return isNaN(num) ? 0 : num;
}

/**
 * Ambil semua baris transaksi dari sheet.
 * Return array of objects dengan key sesuai kolom.
 */
async function getAllTransactions() {
  const token = await getAccessToken();
  const range = encodeURIComponent(`${SHEET_NAME}!A:I`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  const data = await res.json();

  if (data.error) {
    throw new Error(`[SHEETS] Get all transactions failed: ${JSON.stringify(data.error)}`);
  }

  const rows = data.values || [];
  if (rows.length <= 1) return []; // Hanya header

  return rows.slice(1).map((row) => ({
    tanggalTransaksi: row[0] || "",
    jenis: row[1] || "Pengeluaran",
    nominal: parseNominalSafe(row[2]),
    kategori: row[3] || "Other Category",
    keterangan: row[4] || "",
    sof: row[5] || "BRI",
    sumberData: row[6] || "Teks Manual",
    createdBy: row[7] || "",
    timestamp: row[8] || "",
  }));
}

module.exports = { appendTransaction, deleteRow, getLastRow, getAllTransactions, getAccessToken, formatDate };
