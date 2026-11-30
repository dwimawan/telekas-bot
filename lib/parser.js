// lib/parser.js
// ─────────────────────────────────────────────────────────────────────────────
// Regex-based parser untuk teks transaksi (FR-02).
// Mendukung beberapa format input:
//
//   1. Nominal di depan:
//      "50000 makan siang di warteg"
//      "25k bakso"
//
//   2. Nominal di belakang:
//      "Periksa gigi 265k"
//      "belanja sayur pasar 125rb"
//
//   3. Format bebas / kata-kata (nominal ditulis dengan kata "ribu"/"juta"):
//      "beli beras 75 ribu"
//      "bayar listrik 200k"
//
//   4. Paksa kategori dengan tagar di akhir teks:
//      "50rb bensin stylo #transport"
//      "Periksa gigi 265k #kesehatan"
//   5. Source of Fund (SOF) dengan @ di akhir teks:
//      "50k makan @BRI", "30rb pulsa @Jago"
// ─────────────────────────────────────────────────────────────────────────────

// Nilai di bawah ini hanya default. Nilai aktif dibaca dari tabel app_settings
// (diubah lewat halaman Pengaturan di dashboard), lihat lib/settings.js.

// Daftar SOF yang dikenal (case-insensitive)
const KNOWN_SOF = ["BRI", "Jago", "Seabank", "LinkAja", "Cash", "DP", "DK", "GoPay"];
const DEFAULT_SOF = "BRI";

// Mapping kategori berdasarkan kata kunci di keterangan/kategori
// Format: array of objects dengan keywords dan category
// Urutan penting: lebih spesifik dulu, akan di-check dari atas ke bawah
const CATEGORY_KEYWORD_MAP = [
    {
        keywords: [
            // =========================
            // RESTAURANT / CAFE / BRAND
            // =========================
            'wingstop', 'pepper lunch', 'gyu kaku', 'marugame', 'ichiban', 'hachi grill', 'rm ampera', 'lawson', 'lokomart', 'sbux', 'coffee', 'kopi', 'cafe', 'kafe', 'kitchen', 'warkop', 'angkringan', 'warung', 'warteg', 'resto', 'reva selamat riadi',

            // =========================
            // MAKANAN SIAP SAJI
            // =========================
            'makan', 'food', 'pecel', 'pecel lele', 'mie ayam', 'bakso', 'ramen', 'bakmi', 'mie', 'mie goreng', 'mie rebus', 'kwetiau', 'bihun', 'sohun', 'spaghetti', 'pasta', 'nasi goreng', 'nasi', 'nasi uduk', 'nasi padang', 'nasi kuning', 'nasi kebuli', 'soto', 'sup', 'sop', 'bubur', 'gado gado', 'ketoprak', 'lontong', 'lontong sayur', 'capcay', 'rawon', 'rendang', 'opor', 'semur', 'ayam', 'ayam goreng', 'ayam bakar', 'ayam geprek', 'bebek', 'bebek goreng', 'iga', 'sate', 'kebab', 'burger', 'pizza',

            // =========================
            // SNACK / JAJANAN
            // =========================
            'snack', 'jajan', 'gorengan', 'cimol', 'cireng', 'siomay', 'hekeng', 'pempek', 'otak otak', 'risol', 'lumpia', 'donat', 'keripik', 'kerupuk', 'emping', 'kacang', 'wafer', 'biskuit', 'cracker', 'permen', 'cokelat', 'popcorn',

            // =========================
            // DAGING / IKAN / PROTEIN
            // =========================
            'telur', 'daging', 'daging sapi', 'daging ayam', 'daging kambing', 'ikan', 'udang', 'cumi', 'kepiting', 'kerang', 'gurame', 'lele', 'nila', 'tongkol', 'bandeng', 'patin', 'tuna', 'salmon', 'teri', 'asin', 'sosis', 'nugget', 'bakso frozen', 'kornet', 'abon', 'ati', 'ampela', 'ceker', 'tempe', 'tahu', 'oncom',

            // =========================
            // SAYUR
            // =========================
            'sayur', 'pakcoy', 'paprika', 'lada', 'sawi', 'bayam', 'kangkung', 'kol', 'kubis', 'wortel', 'buncis', 'kacang panjang', 'brokoli', 'kembang kol', 'timun', 'mentimun', 'tomat', 'terong', 'labu siam', 'pare', 'oyong', 'daun singkong', 'daun kemangi', 'seledri', 'selada', 'sawi putih', 'jamur', 'jamur tiram', 'jamur kuping', 'jagung manis', 'petai', 'jengkol',

            // =========================
            // BUAH
            // =========================
            'pisang', 'apel', 'jeruk', 'mangga', 'alpukat', 'semangka', 'melon', 'anggur', 'pepaya', 'nanas', 'pir', 'stroberi', 'kiwi', 'kelapa', 'kurma', 'lemon', 'jeruk nipis',

            // =========================
            // KARBOHIDRAT & BAHAN POKOK
            // =========================
            'beras', 'ketan', 'jagung', 'singkong', 'ubi', 'ubi jalar', 'kentang', 'roti', 'tawar', 'croissant', 'bun', 'oat', 'oatmeal', 'tepung', 'tepung terigu', 'tepung beras', 'tepung tapioka', 'tepung maizena', 'sagu',

            // =========================
            // BUMBU DAPUR
            // =========================
            'terasi', 'bawang merah', 'bawang putih', 'cabai', 'cabe', 'cabai merah', 'cabai rawit', 'jahe', 'kunyit', 'kencur', 'lengkuas', 'serai', 'daun salam', 'daun jeruk', 'ketumbar', 'kemiri', 'jinten', 'pala', 'kapulaga', 'cengkeh', 'kayu manis', 'asam jawa', 'merica', 'lada hitam', 'garam', 'gula', 'gula pasir', 'gula merah', 'kaldu', 'penyedap', 'micin', 'masako', 'royco', 'kecap', 'kecap manis', 'kecap asin', 'saus sambal', 'saus tomat', 'saus tiram', 'mayones', 'mayo', 'margarin', 'mentega', 'minyak', 'minyak goreng', 'cuka', 'santan',

            // =========================
            // MINUMAN
            // =========================
            'drink', 'teh', 'teh botol', 'es teh', 'es jeruk', 'jus', 'air mineral', 'air putih', 'sirup', 'isotonik', 'susu', 'susu uht', 'susu kental', 'susu coklat', 'krimer', 'yoghurt', 'yakult', 'matcha', 'boba', 'thai tea', 'coklat', 'madu',

            // =========================
            // DAIRY / BAHAN KUE
            // =========================
            'keju', 'selai', 'whipping cream', 'ragi', 'baking powder', 'baking soda', 'vanili', 'coklat bubuk', 'meses',

            // =========================
            // FROZEN FOOD
            // =========================
            'frozen food', 'frozenfood', 'dimsum',

            // =========================
            // BELANJA SEMBAKO
            // =========================
            'sembako', 'belanja dapur', 'belanja harian', 'bahan masak', 'buah', 'sayur mayur'
        ], category: 'Food & Beverage'
    },
    { keywords: ['indomaret', 'groceries', 'alfamart', 'alfagift', 'alfamidi', 'superindo', 'belanja bulanan', 'sekar talango', 'callistashop', 'kirana mart'], category: 'Groceries' },
    { keywords: ['brizzi', 'emoney', 'transport', 'spbu', 'access by kai', 'kencana', 'proban', 'spooring', 'brio', 'tiket bis', 'motor', 'ganti oli', 'bensin'], category: 'Transport' },
    { keywords: ['youtube', 'yutup', 'netflix', 'minsoc', 'billiard', 'margasatwa', 'hotel'], category: 'Entertainment' },
    { keywords: ['bpjs', 'uang bulanan', 'ahmad galih saputra', 'sovia'], category: 'Family' },
    { keywords: ['pulsa', 'paket data', 'im3', 'telkomsel', 'smartfren'], category: 'Gadget & Electronic' },
    { keywords: ['barbershop', 'potong rambut'], category: 'Selfcare' },
    { keywords: ['apotik', 'apotek', 'klinik', 'dokter', 'siloam'], category: 'Healthcare' },
    { keywords: ['uniqlo', 't-shirt', 'decathlon', 'fashion', 'new balance'], category: 'Fashion' },
    { keywords: ['roni robiansyah', 'kos'], category: 'Rent' },
    { keywords: ['rokok', 'mild', 'sampoerna'], category: 'Rokok' },
    { keywords: ['toru', 'laundry', 'mr diy', 'tools', 'pengering', 'kompor', 'gorden', 'sticker', 'omega elektrik'], category: 'Utilities' },
    { keywords: ['wedding'], category: 'Gift' }
];

// Mapping tagar (hashtag) paksa kategori → nama kategori resmi.
// Pengguna bisa menulis "#transport" atau "#kesehatan" di akhir pesan untuk
// override hasil tebakan otomatis. Key harus lowercase, tanpa tagar.
const FORCE_CATEGORY_MAP = {
    makanan: "Food & Beverage",
    food: "Food & Beverage",
    transport: "Transport",
    transportasi: "Transport",
    groceries: "Groceries",
    belanja: "Groceries",
    entertainment: "Entertainment",
    hiburan: "Entertainment",
    kesehatan: "Healthcare",
    health: "Healthcare",
    family: "Family",
    keluarga: "Family",
    gadget: "Gadget & Electronic",
    lainnya: "Other Category",
    other: "Other Category",
};

// Kategori tanpa kata kunci: dipakai lewat #hashtag atau dipilih di dashboard.
const EXTRA_CATEGORIES = ["Jajan", "Saving", "Credit Card", "Lend", "Room Project", "Pemasukan", "Other Category"];

const DEFAULT_SETTINGS = {
    monthlyStartDay: 25,
    weekStartDay: "monday",
    sources: KNOWN_SOF,
    defaultSource: DEFAULT_SOF,
    categories: [
        ...CATEGORY_KEYWORD_MAP.map((e) => ({ name: e.category, keywords: [...new Set(e.keywords)] })),
        ...EXTRA_CATEGORIES.map((name) => ({ name, keywords: [] })),
    ],
};

/**
 * Tebak kategori dari teks keterangan.
 * Kategori dicek urut dari atas ke bawah (urutan = prioritas).
 * @param {string} text
 * @param {string} defaultJenis - "Pemasukan" atau "Pengeluaran"
 * @param {Array<{name: string, keywords: string[]}>} categories
 * @returns {string} Nama kategori
 */
function guessCategory(text, defaultJenis, categories) {
    if (!text) {
        return defaultJenis === "Pemasukan" ? "Pemasukan" : "Other Category";
    }

    const lower = text.toLowerCase();

    for (const entry of categories) {
        if (entry.keywords.some((kw) => lower.includes(kw))) {
            return entry.name;
        }
    }

    // Fallback berdasarkan jenis
    return defaultJenis === "Pemasukan" ? "Pemasukan" : "Other Category";
}

/**
 * Ekstrak tagar paksa kategori di akhir teks, jika ada.
 * Contoh: "50rb bensin stylo #transport" → { category: "Transportasi", cleanText: "50rb bensin stylo" }
 * Tagar tidak harus di akhir absolut, tapi pencarian dilakukan global lalu dihapus dari teks.
 * @param {string} text
 * @returns {{ category: string|null, cleanText: string }}
 */
function extractForcedCategory(text, categories) {
    const hashtagMatch = text.match(/#([a-zA-Z]+)\s*$/);

    if (!hashtagMatch) {
        return { category: null, cleanText: text };
    }

    const tag = hashtagMatch[1].toLowerCase();
    // Nama kategori lebih dulu, tanpa spasi/simbol ("#roomproject" → "Room Project"),
    // baru alias (selama kategorinya masih ada).
    const match =
        categories.find((c) => c.name.toLowerCase().replace(/[^a-z]/g, "") === tag) ||
        categories.find((c) => c.name === FORCE_CATEGORY_MAP[tag]);
    const category = match ? match.name : null;

    // Hapus tagar dari teks (terlepas dikenali atau tidak, agar tidak ikut jadi keterangan)
    const cleanText = text.slice(0, hashtagMatch.index).trim();

    return { category, cleanText };
}

/**
 * Ekstrak Source of Fund (SOF) dari teks dengan pola @SofName.
 * Contoh: "50k makan @BRI" → { sof: "BRI", cleanText: "50k makan" }
 * Jika tidak ada @SOF atau tidak dikenal, return sumber dana default.
 * @param {string} text
 * @returns {{ sof: string, cleanText: string }}
 */
function extractSOF(text, { sources, defaultSource }) {
    const names = sources.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const pattern = new RegExp(`@(${names.join("|")})(?=\\s|$)`, "i");
    const match = text.match(pattern);

    if (!match) {
        return { sof: defaultSource, cleanText: text };
    }

    const sof = sources.find((s) => s.toLowerCase() === match[1].toLowerCase());
    const cleanText = text.slice(0, match.index).trim() + " " + text.slice(match.index + match[0].length).trim();
    return { sof: sof || defaultSource, cleanText: cleanText.trim() };
}

/**
 * Parse nominal dari berbagai format penulisan Indonesia:
 * - "50000" → 50000
 * - "50k" / "50rb" / "50ribu" → 50000
 * - "1.5jt" / "1,5jt" / "1jt" → 1000000 / 1500000 / 1000000
 * - "1.500.000" / "1,500,000" → 1500000
 * - "75 ribu" / "2 juta" (dengan spasi sebelum satuan kata) → 75000 / 2000000
 * @param {string} str
 * @returns {number|null}
 */
function parseNominal(str) {
    if (!str) return null;

    const s = str.trim().toLowerCase().replace(/\s+/g, "");

    // Handle jutaan: "1.5jt", "1,5jt", "2jt", "1.5juta"
    const jutaMatch = s.match(/^(\d+[.,]?\d*)\s*j(t|uta)?$/);
    if (jutaMatch) {
        const num = parseFloat(jutaMatch[1].replace(",", "."));
        return Math.round(num * 1_000_000);
    }

    // Handle ribuan: "50k", "50rb", "50ribu", "150k"
    const ribuMatch = s.match(/^(\d+[.,]?\d*)\s*(k|rb|ribu)$/);
    if (ribuMatch) {
        const num = parseFloat(ribuMatch[1].replace(",", "."));
        return Math.round(num * 1_000);
    }

    // Handle angka biasa dengan pemisah ribuan: "1.500.000" atau "1,500,000"
    const plainMatch = s.match(/^[\d.,]+$/);
    if (plainMatch) {
        // Deteksi apakah titik/koma sebagai pemisah ribuan atau desimal
        const cleaned = s
            .replace(/\./g, "") // hapus titik (pemisah ribuan)
            .replace(/,/g, ""); // hapus koma
        const num = parseInt(cleaned, 10);
        return isNaN(num) ? null : num;
    }

    return null;
}

/**
 * Cari kandidat token nominal di mana saja dalam teks (bukan hanya di depan).
 * Mendukung dua bentuk penulisan satuan:
 *   - Menyatu dengan angka: "75rb", "265k", "1.5jt"
 *   - Terpisah spasi (kata penuh): "75 ribu", "2 juta"
 *
 * Mengembalikan token pertama yang match beserta posisi (index awal & akhir
 * di teks asli) supaya bisa "dipotong" untuk menyisakan keterangan.
 *
 * @param {string} text
 * @returns {{ match: string, nominal: number, start: number, end: number } | null}
 */
function findNominalToken(text) {
    // Regex tunggal yang menangkap:
    //   group 1: angka (boleh pakai . atau , sebagai pemisah)
    //   group 2: satuan opsional, boleh menyatu langsung atau dipisah spasi
    //            (k|rb|ribu|jt|juta)
    // \b dipakai di awal angka agar tidak nyangkut di tengah kata lain.
    const pattern = /\b(\d+(?:[.,]\d+)?)\s*(ribu|ribuan|rb|juta|jt|k)?\b/gi;

    let match;
    while ((match = pattern.exec(text)) !== null) {
        const numberPart = match[1];
        const unitPart = match[2] || "";
        const combined = `${numberPart}${unitPart}`;
        const nominal = parseNominal(combined);

        if (nominal && nominal > 0) {
            return {
                match: match[0],
                nominal,
                start: match.index,
                end: match.index + match[0].length,
            };
        }
    }

    return null;
}

/**
 * Parse pesan teks transaksi dari pengguna.
 *
 * Pola yang dikenali (dicoba berurutan):
 * 1. Nominal di depan:    "50000 makan siang warteg", "25k bakso"
 * 2. Nominal di belakang: "Periksa gigi 265k", "belanja sayur pasar 125rb"
 * 3. Format bebas/kata:   "beli beras 75 ribu", "bayar listrik 200k"
 * 4. Paksa kategori:      tambahkan "#kategori" di akhir teks, contoh:
 *                         "50rb bensin stylo #transport"
 * 5. Source of Fund:      tambahkan "@bank" di akhir teks, contoh:
 *                         "50k makan @BRI", "30rb pulsa @Jago"
 *
 * @param {string} text - Pesan mentah dari pengguna
 * @param {typeof DEFAULT_SETTINGS} [settings] - Pengaturan aktif
 * @returns {{ nominal, jenis, kategori, keterangan, sof, tanggalTransaksi } | null}
 */
function parseTransaction(text, settings = DEFAULT_SETTINGS) {
    if (!text || typeof text !== "string") return null;

    let trimmed = text.trim();

    // ── Step 1: Ekstrak tagar paksa kategori (jika ada) ───────────────────────
    const { category: forcedCategory, cleanText } = extractForcedCategory(trimmed, settings.categories);
    trimmed = cleanText;

    if (!trimmed) return null;

    // ── Step 2: Ekstrak Source of Fund (SOF) ──────────────────────────────────
    const { sof, cleanText: textAfterSOF } = extractSOF(trimmed, settings);
    trimmed = textAfterSOF;

    if (!trimmed) return null;

    // ── Step 3: Deteksi tanda pemasukan/pengeluaran eksplisit ─────────────────
    let jenis = "Pengeluaran"; // default
    let rawText = trimmed;
    const hasSign = /^[+-]/.test(rawText);

    if (rawText.startsWith("+")) {
        jenis = "Pemasukan";
        rawText = rawText.slice(1).trim();
    } else if (rawText.startsWith("-")) {
        jenis = "Pengeluaran";
        rawText = rawText.slice(1).trim();
    }

    // ── Step 4: Cari token nominal di mana saja dalam teks ────────────────────
    // Mendukung nominal di depan ("50k makan"), di belakang ("makan 50k"),
    // dan format kata terpisah ("makan 50 ribu").
    const nominalToken = findNominalToken(rawText);

    if (!nominalToken) return null;

    const { nominal, start, end } = nominalToken;

    // Sisa teks setelah nominal dihapus → jadi keterangan.
    // Gabungkan bagian sebelum & sesudah token nominal, lalu rapikan spasi.
    const before = rawText.slice(0, start).trim();
    const after = rawText.slice(end).trim();
    const keterangan = [before, after].filter(Boolean).join(" ").trim();

    // ── Step 5: Override jenis jika ada kata kunci pemasukan di keterangan ───
    // Tanda +/- yang diketik selalu menang; #pemasukan juga berarti pemasukan.
    if (!hasSign) {
        const pemasukanEntry = settings.categories.find((c) => c.name === "Pemasukan");
        const matchesKeyword = pemasukanEntry?.keywords.some((kw) => keterangan.toLowerCase().includes(kw));
        if (forcedCategory === "Pemasukan" || matchesKeyword) {
            jenis = "Pemasukan";
        }
    }

    // ── Step 6: Tentukan kategori — tagar paksa selalu menang ─────────────────
    const kategori = forcedCategory || guessCategory(keterangan, jenis, settings.categories);

    return {
        nominal,
        jenis,
        kategori,
        keterangan,
        sof,
        tanggalTransaksi: getTodayDate(),
    };
}

/**
 * Tanggal hari ini dalam format DD/MM/YYYY (WIB).
 */
function getTodayDate() {
    return new Date().toLocaleDateString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    });
}

/**
 * Format nominal ke rupiah untuk ditampilkan.
 * @param {number} nominal
 * @returns {string} "Rp 50.000"
 */
function formatRupiah(nominal) {
    return (
        "Rp " +
        Number(nominal).toLocaleString("id-ID", {
            minimumFractionDigits: 0,
        })
    );
}

module.exports = { parseTransaction, formatRupiah, getTodayDate, DEFAULT_SETTINGS };