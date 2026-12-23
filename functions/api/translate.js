/**
 * SynthozaPro — Endpoint Backend Cloudflare Pages Functions (/api/translate)
 * Letakkan berkas ini persis di: functions/api/translate.js (di root proyek, BUKAN di dalam public/).
 *
 * Variabel Lingkungan (Environment Variables / Secrets) di Cloudflare Pages:
 * - GEMINI_API_KEY : (Wajib) Kunci API Google Gemini (simpan sebagai Secret / Encrypted).
 * - GEMINI_MODELS  : (Opsional) Daftar model dipisahkan koma, misal: "gemini-3.5-flash-lite,gemini-3.6-flash,gemini-3.1-flash-lite"
 * - ALLOWED_ORIGIN : (Opsional) Origin CORS yang diizinkan, default "*".
 */

// ============================================================================
// 1. KONFIGURASI & BATASAN SERVER
// ============================================================================

const MAX_TEXT_LENGTH = 3000;
const MAX_GLOSSARY_ITEMS = 60;
const MAX_GLOSSARY_TERM_LEN = 120;
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 menit
const UPSTREAM_TIMEOUT_MS = 30000; // 30 detik

// Rantai model aktif (utama + 2 model cadangan berbeda) di Google AI Studio
const DEFAULT_GEMINI_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.6-flash",
  "gemini-3.1-flash-lite"
];

// Rate limiter best-effort per isolate Workers (untuk pembatasan global ketat,
// gunakan juga menu Security > WAF > Rate limiting rules di Dashboard Cloudflare).
const rateLimitStore = new Map();

// ============================================================================
// 2. PEDOMAN SUB-DISIPLIN STUDI ISLAM (OTORITATIF DI SISI SERVER)
// ============================================================================

const DISCIPLINE_GUIDELINES = {
  "Tafsir & Ulumul Qur'an":
    "Gunakan terminologi baku Ulumul Qur'an dan Tafsir (mis. al-muhkam wa al-mutasyabih, asbab al-nuzul, al-nasikh wa al-mansukh, al-makki wa al-madani, qira'at, munasabah, tafsir bi al-ma'tsur vs. bi al-ra'yi). Bedakan secara tajam antara 'التأويل / al-ta'wil' (pemalingan makna lafaz dari makna zahir ke makna yang lebih kuat karena qarinah dalam tradisi tafsir/usul) dan 'التفسير / al-tafsir' (penjelasan makna zahir ayat). Hindari pengaburan istilah 'النسخ' (penghapusan hukum/tilawah ayat) dengan arti penyalinan teks biasa.",
  "Ilmu Hadis & Musthalah":
    "Gunakan terminologi baku Musthalah al-Hadits sesuai tradisi Ibn al-Shalah dan al-Hafizh Ibn Hajar. Bedakan makna teknis istilah yang tumpang tindih dengan disiplin lain: 'العلة / al-'illah' DI SINI bermakna cacat tersembunyi yang mencederai kesahihan sanad atau matan hadis ('illah qadihah), BUKAN alasan hukum (ratio legis) sebagaimana dalam Usul Fikih dan BUKAN huruf penyakit dalam Nahwu-Sharaf; 'الوضع / al-wadh'' bermakna pemalsuan hadis (mawdhu'), BUKAN peletakan makna bahasa; 'السند / al-sanad' berarti mata rantai perawi; 'المتن / al-matn' berarti redaksi hadis; pertahankan presisi gradasi 'الشاذ، المنكر، المرسل، المنقطع، المعضل، المدلس، المتواتر، الآحاد، الجرح والتعديل'.",
  "Fikih & Usul Fikih":
    "Gunakan terminologi baku Fikih dan Usul Fikih sesuai literatur klasik (al-Mustashfa, al-Risalah, Jam' al-Jawami'). Bedakan makna teknis lintas-disiplin: 'العلة / al-'illah' DI SINI bermakna alasan hukum / sifat tampak yang terukur dan menjadi dasar penetapan hukum (ratio legis), BUKAN cacat sanad dalam Ilmu Hadis atau huruf penyakit dalam Nahwu-Sharaf; bedakan 'الحكم التكليفي' (wajib, mandub, mubah, makruh, haram) dengan 'الحكم الوضعي' (sabab, syart, mani', sahih, fasid/batil); jaga presisi 'القياس، الاستحسان، الاستصحاب، المصلحة المرسلة، سد الذرائع، العام والخاص، المطلق والمقيد، المنطوق والمفهوم، الإجماع'.",
  "Ilmu Kalam & Akidah":
    "Gunakan terminologi baku Teologi Islam / Ilmu Kalam (Asy'ariyyah, Maturidiyyah, Mu'tazilah, Athariyyah) secara objektif dan akurat. Jaga presisi istilah seperti 'الذات والصفات، الكسب، القدر والجبر والاختيار، التنزيه والتشبيه، التفويض والتأويل، التوحيد، الجوهر والعرض، الحدوث والقدم، الكلام النفسي واللفظي'. Hindari mereduksi istilah kalam klasik ke padanan filsafat modern yang menggeser nuansa epistemologisnya.",
  "Tasawuf & Akhlak":
    "Gunakan terminologi baku Tasawuf dan Akhlak sesuai al-Risalah al-Qusyairiyyah dan Al-Ta'rifat al-Jurjani. Bedakan makna teknis lintas-disiplin: 'الحال / al-hal' DI SINI bermakna kondisi ruhani karunia Ilahi yang hadir di hati tanpa diusahakan (berbeda dengan 'المقام / al-maqam' yang dicapai melalui riyadah), BUKAN keterangan keadaan sintaksis (hal) dalam ilmu Nahwu; jaga presisi 'الفناء والبقاء، الذوق، الكشف، الوجد، السكر والصحو، الزهد، الورع، المجاهدة، المراقبة، المحاسبة'.",
  "Sejarah & Pemikiran Islam":
    "Gunakan terminologi akademik Historiografi Islam dan Pemikiran Islam Klasik-Kontemporer. Jaga nuansa historis dan konseptual istilah seperti 'الخلافة والإمامة، التراث والحداثة، التجديد والإصلاح، المقاصد، الوسطية، الاجتهاد الجماعي، فقه الحضارة، فقه الواقع، المواطنة، النهضة، السلفية والإسلاموية'. Pastikan periodisasi, nama tokoh, aliran pemikiran, serta transliterasi ilmiah konsisten."
};

const ALLOWED_SOURCE_LANGS = new Set(["auto", "ID", "AR", "EN"]);
const ALLOWED_TARGET_LANGS = new Set(["ID", "AR", "EN"]);

const ALLOWED_FIELDS = new Set([
  "Umum / Otomatis",
  "Pendidikan",
  "Bahasa",
  "Hukum",
  "Ekonomi",
  "Sosial",
  "Politik",
  "Pariwisata",
  "Kuliner",
  ...Object.keys(DISCIPLINE_GUIDELINES)
]);

const ALLOWED_TEXT_NATURES = new Set([
  "Umum / Akademik Diskursif",
  "Teks Turats / Kitab Ulama (Syarh, Hasyiyah, Fatwa)",
  "Teks Sakral / Wahyu (Ayat Al-Qur'an & Hadis)"
]);

const SACRED_ETHICAL_REMINDER =
  "Catatan Etis Teks Wahyu: Hasil terjemahan AI bersifat bantu-riset dan bukan otoritas tafsir maupun penetapan hukum. Harap merujuk pada terjemahan otoritatif (seperti LPMQ Kementerian Agama RI) serta kitab tafsir atau syarah hadis muktabar.";

// ============================================================================
// 3. FUNGSI UTILITAS KEAMANAN, VALIDASI, CORS & RATE LIMITING
// ============================================================================

function getAllowedOrigin(env) {
  return typeof env?.ALLOWED_ORIGIN === "string" && env.ALLOWED_ORIGIN.trim()
    ? env.ALLOWED_ORIGIN.trim()
    : "*";
}

function corsHeaders(env, extra = {}) {
  return {
    "Access-Control-Allow-Origin": getAllowedOrigin(env),
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...extra
  };
}

function jsonResponse(payload, status, env, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: corsHeaders(env, {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders
    })
  });
}

function sanitizeOption(value, fallback, maxLen = 80) {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, maxLen);
  return cleaned || fallback;
}

function resolveTextNature(rawNature) {
  const safeNature = ALLOWED_TEXT_NATURES.has(rawNature)
    ? rawNature
    : "Umum / Akademik Diskursif";

  if (safeNature.startsWith("Teks Sakral / Wahyu")) {
    return {
      textNature: safeNature,
      isSacred: true,
      isTurats: false,
      instruction: `KATEGORI TEKS SAKRAL / WAHYU (AYAT AL-QUR'AN & HADIS) — PROTOKOL KETAT:
- Terapkan kehati-hatian tertinggi (pendekatan konservatif dan setia pada redaksi nas).
- DILARANG KERAS melakukan tafsir spekulatif, penambahan opini teologis/hukum pribadi, atau parafrase bebas yang menyimpang dari makna zahir yang disepakati ulama.
- Pertahankan keutuhan ungkapan keagamaan dengan padanan yang berwibawa dan jelas.
- WAJIB cantumkan pengingat eksplisit di "translator_notes" agar pengguna merujuk kepada terjemahan resmi otoritatif (seperti LPMQ Kementerian Agama RI untuk Al-Qur'an) serta kitab tafsir atau syarah hadis muktabar (mis. Tafsir al-Thabari, Ibn Katsir, Fath al-Bari, Syarh Shahih Muslim al-Nawawi).`
    };
  }

  if (safeNature.startsWith("Teks Turats")) {
    return {
      textNature: safeNature,
      isSacred: false,
      isTurats: true,
      instruction: `KATEGORI TEKS TURATS / KITAB ULAMA (SYARH, HASYIYAH, FATWA):
- Jaga kesetiaan terhadap struktur argumentasi dan pola kalimat klasik (mis. struktur ta'rif, taqsim, i'tiradh wa jawab, matan-syarh).
- Terapkan strategi foreignization terkendali untuk istilah kunci teknis (musthalahat) dengan menyertakan transliterasi baku di dalam tanda kurung bila relevan (mis. al-istihsan, al-'illah, al-maslahah al-mursalah).
- Catat secara objektif pada analisis/catatan penerjemah jika terdapat nuansa perbedaan mazhab (Hanafi, Maliki, Syafi'i, Hanbali, atau aliran kalam/usul tertentu) yang memengaruhi pilihan makna.`
    };
  }

  return {
    textNature: safeNature,
    isSacred: false,
    isTurats: false,
    instruction:
      "KATEGORI UMUM / AKADEMIK DISKURSIF: Gunakan gaya bahasa ilmiah/akademik yang jernih, proporsional, dan objektif sesuai konteks teks sumber."
  };
}

function sanitizeGlossary(rawGlossary) {
  if (!Array.isArray(rawGlossary)) return [];
  const result = [];
  for (const item of rawGlossary) {
    if (result.length >= MAX_GLOSSARY_ITEMS) break;
    if (!item || typeof item !== "object") continue;
    const source = sanitizeOption(item.source, "", MAX_GLOSSARY_TERM_LEN);
    const target = sanitizeOption(item.target, "", MAX_GLOSSARY_TERM_LEN);
    if (source && target) {
      result.push({ source, target });
    }
  }
  return result;
}

function getClientIp(request) {
  const cfIp = request.headers.get("CF-Connecting-IP");
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get("X-Forwarded-For");
  if (forwarded && forwarded.trim()) return forwarded.split(",")[0].trim();
  return "unknown";
}

function checkRateLimit(ip) {
  const now = Date.now();

  if (rateLimitStore.size > 500) {
    for (const [key, timestamps] of rateLimitStore.entries()) {
      const valid = timestamps.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (valid.length === 0) rateLimitStore.delete(key);
      else rateLimitStore.set(key, valid);
    }
  }

  const timestamps = (rateLimitStore.get(ip) || []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW_MS
  );

  if (timestamps.length >= RATE_LIMIT_MAX) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(now);
  rateLimitStore.set(ip, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

function buildSystemPrompt(config) {
  const glossaryInstruction = config.glossary.length
    ? "\nWajib gunakan padanan glosarium berikut secara konsisten:\n" +
      config.glossary.map((g) => `- ${g.source} => ${g.target}`).join("\n")
    : "";

  const targetInstruction = `HANYA terjemahkan ke bahasa ${config.targetLang}. Kosongkan ("") field bahasa lainnya.`;

  const disciplineGuideline = DISCIPLINE_GUIDELINES[config.field] || "";
  const isIslamicDiscipline = Boolean(disciplineGuideline);
  const disciplineInstruction = disciplineGuideline
    ? `\nPedoman Terminologi Khusus Sub-Disiplin (${config.field}):\n${disciplineGuideline}`
    : "";

  const isFullAnalysis = config.analysisMode === "Analisis Lengkap + Transliterasi";
  const isConciseMode = config.analysisMode === "Tanpa Catatan (Ringkas)";

  const dilalahPriorityInstruction = isConciseMode
    ? "Mode ringkas aktif: kosongkan field analisis kecuali peringatan etis wajib pada Teks Sakral di translator_notes."
    : (isIslamicDiscipline || config.natureMeta.isTurats || config.natureMeta.isSacred || isFullAnalysis)
      ? `WAJIB isi "dilalah_analysis" secara tajam dan terstruktur (dalam bahasa Indonesia akademik) dengan membedah:
  a. Indikasi makna (dilalah): haqiqah vs. majaz, 'amm vs. khass, mutlaq vs. muqayyad, atau mantuq vs. mafhum (muwafaqah/mukhalafah) apabila relevan dengan teks.
  b. Klarifikasi istilah teknis (musthalahat) kunci yang muncul pada teks beserta potensi pergeseran makna antar-disiplin keilmuan Islam (mis. perbedaan makna suatu istilah di Usul Fikih, Ilmu Hadis, Tasawuf, Ilmu Kalam, dan Nahwu-Sharaf).`
      : `Isi "dilalah_analysis" jika terdapat istilah teknis keislaman, indikasi makna (dilalah), atau nuansa semantik khusus yang relevan; jika tidak relevan boleh dikosongkan ("").`;

  return `Anda adalah SynthozaPro, penerjemah ahli akademik multibahasa (Indonesia, Arab, Inggris) dengan spesialisasi mendalam pada Studi Islam (Dirasat Islamiyah), Nahwu-Sharaf, Balaghah, Usul Fikih, Musthalah al-Hadits, PUEBI, dan English Grammar.

Pedoman Umum:
1. Ragam Bahasa: Gunakan bahasa Arab baku (Al-Fusha modern atau klasik sesuai parameter) yang resmi, objektif, dan berwibawa sesuai konvensi penulisan ilmiah (atau bahasa Indonesia/Inggris akademik baku).
2. Ketepatan Nahwu, Sharaf, & Struktur: Terapkan kesesuaian mudzakkar-muannats, mufrad-mutsanna-jamak, idhafah, na't-man'ut, harakat pada kata kunci anti-ambigu, serta tanda baca Arab baku (، ؛ . : « »).
3. Integritas Makna: Pertahankan makna proposisional, tingkat kepastian ilmiah, dan konsistensi istilah tanpa menambah opini pribadi atau mengurangi isi.
4. Bidang Keilmuan: ${config.field}. Gunakan terminologi baku yang presisi sesuai bidang tersebut.${disciplineInstruction}
5. Otoritas & Kategori Teks: ${config.natureMeta.textNature}.
${config.natureMeta.instruction}
6. Lapisan Analisis Dilalah & Musthalahat:
${dilalahPriorityInstruction}
7. Transliterasi Latin-Arab: Jika menerjemahkan ke bahasa Arab, SEMUA kata asing non-Arab (nama diri, tempat, merek, singkatan, istilah teknis) WAJIB ditransliterasikan sepenuhnya ke aksara Arab sesuai fonetik yang natural. DILARANG KERAS mencampur huruf Arab dan Latin dalam satu kata (contoh SALAH: جember, contoh BENAR: جمبر).

Parameter tugas:
- Bahasa Sumber: ${config.sourceLang}
- Target Terjemahan: ${targetInstruction}
- Laras/Gaya Bahasa: ${config.register}
- Varian Bahasa Arab: ${config.arabicVariant}
- Harakat Arab: ${config.harakat}
- Varian Bahasa Inggris: ${config.englishVariant}
- Mode Analisis: ${config.analysisMode}${glossaryInstruction}

Balas HANYA dengan JSON valid tanpa teks tambahan:
{
  "detected_lang": "ID | AR | EN",
  "translations": {
    "id": "",
    "ar": "",
    "en": ""
  },
  "transliteration": "",
  "syntax_analysis": "analisis sintaksis/nahwu-sharaf terpisah jika relevan atau diminta",
  "balaghah_analysis": "analisis balaghah/gaya bahasa terpisah jika relevan atau diminta",
  "dilalah_analysis": "analisis dilalah (haqiqah/majaz, 'amm/khass, mutlaq/muqayyad, mantuq/mafhum) serta klarifikasi musthalahat dan pergeseran makna lintas-disiplin Studi Islam",
  "translator_notes": "catatan penerjemah singkat terkait pilihan padanan, nuansa mazhab, atau pengingat rujukan otoritatif jika teks sakral"
}`;
}

function getConfiguredModels(env) {
  const envModels = env?.GEMINI_MODELS;
  if (typeof envModels === "string" && envModels.trim()) {
    const parsed = Array.from(
      new Set(
        envModels
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean)
      )
    );
    if (parsed.length) return parsed;
  }
  return DEFAULT_GEMINI_MODELS;
}

// ============================================================================
// 4. HANDLER CLOUDFLARE PAGES FUNCTIONS (/api/translate)
// ============================================================================

export async function onRequestOptions(context) {
  return new Response(null, {
    status: 204,
    headers: corsHeaders(context.env)
  });
}

export async function onRequestGet(context) {
  return jsonResponse(
    {
      error:
        "Endpoint SynthozaPro /api/translate aktif, tetapi metode GET tidak diizinkan. Gunakan metode POST dari aplikasi."
    },
    405,
    context.env
  );
}

export async function onRequestPost(context) {
  const { request, env } = context;

  // Periksa ketersediaan API Key di Environment Variables / Secrets Cloudflare
  const apiKey =
    typeof env?.GEMINI_API_KEY === "string" ? env.GEMINI_API_KEY.trim() : "";
  if (!apiKey) {
    return jsonResponse(
      {
        error:
          "Konfigurasi server belum lengkap (GEMINI_API_KEY tidak ditemukan di Cloudflare Pages)."
      },
      500,
      env
    );
  }

  // Terapkan rate limit (best-effort 10 permintaan/menit/IP per isolate)
  const clientIp = getClientIp(request);
  const limit = checkRateLimit(clientIp);
  if (!limit.allowed) {
    return jsonResponse(
      {
        error: `Batas permintaan Mode Server tercapai (maks. ${RATE_LIMIT_MAX}/menit). Coba lagi dalam ${limit.retryAfterSec} detik atau gunakan API Key pribadi.`
      },
      429,
      env,
      { "Retry-After": String(limit.retryAfterSec) }
    );
  }

  // Parsing & validasi body JSON
  let body;
  try {
    const rawBody = (await request.text()).trim();
    body = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return jsonResponse(
      { error: "Format JSON pada body permintaan tidak valid." },
      400,
      env
    );
  }

  if (!body || typeof body !== "object") {
    return jsonResponse(
      { error: "Payload permintaan harus berupa objek JSON." },
      400,
      env
    );
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return jsonResponse(
      { error: "Teks sumber tidak boleh kosong." },
      400,
      env
    );
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return jsonResponse(
      {
        error: `Panjang teks melebihi batas Mode Server (maksimal ${MAX_TEXT_LENGTH.toLocaleString("id-ID")} karakter).`
      },
      400,
      env
    );
  }

  const rawSourceLang =
    typeof body.sourceLang === "string" ? body.sourceLang.trim() : "auto";
  const rawTargetLang =
    typeof body.targetLang === "string"
      ? body.targetLang.trim().toUpperCase()
      : "ID";

  const sourceLang = ALLOWED_SOURCE_LANGS.has(rawSourceLang)
    ? rawSourceLang
    : "auto";
  const targetLang = ALLOWED_TARGET_LANGS.has(rawTargetLang)
    ? rawTargetLang
    : "ID";
  const field = ALLOWED_FIELDS.has(body.field) ? body.field : "Umum / Otomatis";
  const natureMeta = resolveTextNature(body.textNature);

  // Pedoman sub-disiplin dan otoritas teks ditetapkan 100% di sisi server
  const config = {
    sourceLang,
    targetLang,
    register: sanitizeOption(body.register, "Otomatis (Sesuai Konteks)"),
    arabicVariant: sanitizeOption(body.arabicVariant, "Fusha Modern (MSA)"),
    harakat: sanitizeOption(body.harakat, "Posisi Kunci (Anti-Ambiguitas)"),
    englishVariant: sanitizeOption(body.englishVariant, "American English (US)"),
    analysisMode: sanitizeOption(body.analysisMode, "Sertakan Jika Relevan"),
    field,
    natureMeta,
    glossary: sanitizeGlossary(body.glossary)
  };

  const systemPrompt = buildSystemPrompt(config);
  const models = getConfiguredModels(env);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  let lastError = "Gagal menghubungi layanan Gemini API.";
  let lastStatus = 502;

  try {
    for (let i = 0; i < models.length; i++) {
      const model = models[i];
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

      const upstreamRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${systemPrompt}\n\nTeks sumber:\n${text}` }]
            }
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json"
          }
        }),
        signal: controller.signal
      });

      const upstreamData = await upstreamRes.json().catch(() => ({}));

      if (upstreamRes.ok) {
        const rawOutput =
          upstreamData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const cleaned = rawOutput
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();

        let parsed;
        try {
          parsed = JSON.parse(cleaned);
        } catch {
          parsed = {
            detected_lang: "-",
            translations: {
              id: targetLang === "ID" ? cleaned : "",
              ar: targetLang === "AR" ? cleaned : "",
              en: targetLang === "EN" ? cleaned : ""
            },
            transliteration: "",
            syntax_analysis: "",
            balaghah_analysis: "",
            dilalah_analysis: "",
            translator_notes: ""
          };
        }

        let translatorNotes =
          typeof parsed.translator_notes === "string"
            ? parsed.translator_notes.trim()
            : "";

        // Pengaman lapis kedua: pastikan pengingat etis selalu hadir untuk Teks Sakral / Wahyu
        if (
          natureMeta.isSacred &&
          !/lpmq|kemenag|kementerian agama|tafsir|syarah/i.test(translatorNotes)
        ) {
          translatorNotes = translatorNotes
            ? `${translatorNotes}\n\n${SACRED_ETHICAL_REMINDER}`
            : SACRED_ETHICAL_REMINDER;
        }

        return jsonResponse(
          {
            detected_lang:
              typeof parsed.detected_lang === "string"
                ? parsed.detected_lang
                : "-",
            translations: {
              id:
                typeof parsed.translations?.id === "string"
                  ? parsed.translations.id
                  : "",
              ar:
                typeof parsed.translations?.ar === "string"
                  ? parsed.translations.ar
                  : "",
              en:
                typeof parsed.translations?.en === "string"
                  ? parsed.translations.en
                  : ""
            },
            transliteration:
              typeof parsed.transliteration === "string"
                ? parsed.transliteration
                : "",
            syntax_analysis:
              typeof parsed.syntax_analysis === "string"
                ? parsed.syntax_analysis
                : "",
            balaghah_analysis:
              typeof parsed.balaghah_analysis === "string"
                ? parsed.balaghah_analysis
                : "",
            dilalah_analysis:
              typeof parsed.dilalah_analysis === "string"
                ? parsed.dilalah_analysis
                : "",
            translator_notes: translatorNotes,
            model_used: model
          },
          200,
          env
        );
      }

      lastStatus = upstreamRes.status;
      lastError =
        upstreamData?.error?.message ||
        `Gagal menghubungi Gemini API (HTTP ${upstreamRes.status}).`;

      const canFallback =
        upstreamRes.status === 503 ||
        upstreamRes.status === 429 ||
        upstreamRes.status === 404 ||
        /high demand|overloaded|try again later|rate limit|not found|not supported/i.test(
          lastError
        );

      if (!canFallback) {
        return jsonResponse(
          { error: lastError },
          upstreamRes.status >= 400 && upstreamRes.status < 600
            ? upstreamRes.status
            : 502,
          env
        );
      }

      if (i < models.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }
    }

    return jsonResponse(
      { error: lastError },
      lastStatus === 429 ? 429 : 503,
      env
    );
  } catch (err) {
    if (err?.name === "AbortError") {
      return jsonResponse(
        {
          error: "Waktu permintaan ke layanan AI habis. Silakan coba lagi."
        },
        504,
        env
      );
    }
    return jsonResponse(
      {
        error:
          err?.message ||
          "Terjadi kesalahan internal pada server terjemahan Cloudflare."
      },
      500,
      env
    );
  } finally {
    clearTimeout(timeoutId);
  }
}