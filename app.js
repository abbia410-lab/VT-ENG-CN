/* English → Mandarin translator + in-browser Whisper speech scoring. */

const $ = (id) => document.getElementById(id);
const CDN = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.js";

const MODEL_LABELS = {
  "Xenova/whisper-small": "whisper-small",
  "Xenova/whisper-base": "whisper-base",
  "Xenova/whisper-tiny": "whisper-tiny"
};

let zhVoices = [];
let busy = false;
let audioState = null;
let needsRetry = false;
const SCORE_BTN_LABEL = "開始評分 Score / Analyze";
let recorder = null;
let recChunks = [];
let recStream = null;
let recTimer = null;
let recSeconds = 0;

let tf = null;
const pipes = {};

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

function setStatus(msg) {
  $("status").textContent = msg;
}

function setScoreStatus(msg) {
  $("score-status").textContent = msg;
}

function fmtTime(sec) {
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}

/* ------------------------------------------------------------------ */
/* Translation                                                         */
/* ------------------------------------------------------------------ */
function decodeEntities(text) {
  const el = document.createElement("textarea");
  el.innerHTML = text;
  return el.value;
}

async function translateMyMemory(text, src) {
  const res = await fetch(
    "https://api.mymemory.translated.net/get?q=" +
      encodeURIComponent(text) +
      "&langpair=" +
      encodeURIComponent(src + "|zh-CN")
  );
  if (!res.ok) throw new Error("MyMemory HTTP " + res.status);
  const data = await res.json();
  const out = String(data?.responseData?.translatedText || "").trim();
  const bad = ["MYMEMORY WARNING", "QUERY LENGTH LIMIT", "INVALID"];
  if (!out || bad.some((b) => out.toUpperCase().includes(b))) {
    throw new Error("MyMemory unavailable");
  }
  return decodeEntities(out);
}

async function translateGoogle(text, src) {
  const res = await fetch(
    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=" +
      encodeURIComponent(src) +
      "&tl=zh-CN&dt=t&q=" +
      encodeURIComponent(text)
  );
  if (!res.ok) throw new Error("Google HTTP " + res.status);
  const data = await res.json();
  const out = (data[0] || []).map((seg) => (seg && seg[0]) || "").join("");
  if (!out.trim()) throw new Error("Google fallback unavailable");
  return decodeEntities(out.trim());
}

let traditionalizer = null;

function toTraditional(text) {
  try {
    if (!window.OpenCC || !window.OpenCC.Converter) return text;
    if (!traditionalizer) traditionalizer = window.OpenCC.Converter({ from: "cn", to: "twp" });
    return traditionalizer(String(text || ""));
  } catch (e) {
    return text;
  }
}

function toPinyin(hanzi) {
  try {
    if (window.pinyinPro && window.pinyinPro.pinyin) {
      return window.pinyinPro.pinyin(window.SpeechScoring.normalize(hanzi), {
        toneType: "symbol",
        type: "string"
      });
    }
  } catch (e) {
    /* pinyin is a bonus */
  }
  return "";
}

const VI_CHAR_RE = /[\u0103\u00e2\u0111\u00ea\u00f4\u01a1\u01b0\u0102\u00c2\u0110\u00ca\u00d4\u01a0\u01af\u00e1\u00e0\u1ea3\u00e3\u1ea1\u1ea5\u1ea7\u1ea9\u1eab\u1ead\u1eaf\u1eb1\u1eb3\u1eb5\u1eb7\u00e9\u00e8\u1ebb\u1ebd\u1eb9\u1ebf\u1ec1\u1ec3\u1ec5\u1ec7\u00ed\u00ec\u1ec9\u0129\u1ecb\u00f3\u00f2\u1ecf\u00f5\u1ecd\u1ed1\u1ed3\u1ed5\u1ed7\u1ed9\u1edb\u1edd\u1edf\u1ee1\u1ee3\u00fa\u00f9\u1ee7\u0169\u1ee5\u1ee9\u1eeb\u1eed\u1eef\u1ef1\u00fd\u1ef3\u1ef7\u1ef9\u1ef5]/;

function detectSource(text) {
  return VI_CHAR_RE.test(text) ? "vi" : "en";
}

async function translate() {
  if (busy) return;
  const text = $("input").value.trim();
  if (!text) {
    setStatus("Type a sentence first 🙂");
    return;
  }
  let src = $("source-lang").value;
  if (src === "auto") src = detectSource(text);
  busy = true;
  $("go").disabled = true;
  setStatus("Translating…");

  try {
    let zh;
    try {
      zh = await translateMyMemory(text, src);
    } catch (e) {
      zh = await translateGoogle(text, src);
    }
    // Show Traditional Chinese, but derive pinyin from the original text so
    // pinyin-pro does not pick traditional-only readings (e.g. 車 → jū).
    const zhTraditional = toTraditional(zh);
    $("hanzi").textContent = zhTraditional;
    const py = toPinyin(zh);
    $("pinyin").textContent = py;
    $("pinyin").style.display = py ? "block" : "none";
    $("result").classList.remove("hidden");
    $("target-text").value = zhTraditional;
    setStatus("");
    speak(zhTraditional);
  } catch (e) {
    setStatus("Translation failed — the free translation APIs may be unreachable. Try again.");
  } finally {
    busy = false;
    $("go").disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* TTS                                                                 */
/* ------------------------------------------------------------------ */
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  const all = window.speechSynthesis.getVoices();
  zhVoices = all.filter((v) => v.lang && v.lang.toLowerCase().replace("_", "-").indexOf("zh") === 0);
  const sel = $("voice");
  sel.innerHTML = "";
  if (!zhVoices.length) {
    const o = document.createElement("option");
    o.textContent = "System default (zh-CN)";
    o.value = "-1";
    sel.appendChild(o);
    return;
  }
  zhVoices.forEach((v, i) => {
    const o = document.createElement("option");
    o.value = String(i);
    o.textContent = v.name + " (" + v.lang + ")";
    sel.appendChild(o);
  });
  for (let i = 0; i < zhVoices.length; i++) {
    if (zhVoices[i].lang.toLowerCase().replace("_", "-").indexOf("zh-cn") === 0) {
      sel.value = String(i);
      break;
    }
  }
}

function speak(text) {
  if (!("speechSynthesis" in window)) {
    setStatus("Sorry — this browser doesn't support speech synthesis.");
    return;
  }
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN";
  const idx = parseInt($("voice").value, 10);
  if (!isNaN(idx) && idx >= 0 && zhVoices[idx]) u.voice = zhVoices[idx];
  u.rate = parseFloat($("rate").value);
  window.speechSynthesis.speak(u);
}

/* ------------------------------------------------------------------ */
/* Audio upload / recording                                            */
/* ------------------------------------------------------------------ */
function pickMime() {
  if (!window.MediaRecorder) return "";
  const types = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/mp4",
    "audio/ogg;codecs=opus"
  ];
  return types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

function setAudio(file) {
  if (audioState && audioState.url) URL.revokeObjectURL(audioState.url);
  audioState = { file, url: URL.createObjectURL(file) };
  const player = $("audio-player");
  player.src = audioState.url;
  player.hidden = false;
  const mb = (file.size / 1024 / 1024).toFixed(1);
  $("file-name").textContent = file.name + " · " + mb + " MB";
  $("report").innerHTML = "";

  needsRetry = false;
  const btn = $("score-btn");
  btn.disabled = false;
  btn.textContent = SCORE_BTN_LABEL;
}

async function toggleRecord() {
  if (recorder && recorder.state === "recording") {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setScoreStatus("此瀏覽器不支援麥克風錄音，請改用上傳音檔。");
    return;
  }
  try {
    recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    setScoreStatus("無法取得麥克風權限，請改為上傳音檔。");
    return;
  }

  const mime = pickMime();
  recorder = mime ? new MediaRecorder(recStream, { mimeType: mime }) : new MediaRecorder(recStream);
  recChunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) recChunks.push(e.data);
  };
  recorder.onstop = () => {
    clearInterval(recTimer);
    recTimer = null;
    recSeconds = 0;
    if (recStream) recStream.getTracks().forEach((t) => t.stop());
    const type = recorder.mimeType || "audio/webm";
    const ext = type.indexOf("mp4") >= 0 ? "m4a" : type.indexOf("ogg") >= 0 ? "ogg" : "webm";
    const blob = new Blob(recChunks, { type });
    const file = new File([blob], "recording." + ext, { type });
    setAudio(file);
    $("record-btn").classList.remove("recording");
    $("record-btn").textContent = "● 錄音 Record";
    setScoreStatus("錄音完成，按「開始評分」。");
    recorder = null;
  };

  recorder.start();
  $("record-btn").classList.add("recording");
  $("record-btn").textContent = "■ 停止 (0:00)";
  recSeconds = 0;
  recTimer = setInterval(() => {
    recSeconds += 1;
    $("record-btn").textContent = "■ 停止 (" + fmtTime(recSeconds) + ")";
    if (recSeconds >= 120 && recorder) recorder.stop();
  }, 1000);
}

async function decodeAudio(file) {
  const buf = await file.arrayBuffer();
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new OfflineCtx(1, 1, 16000);
  const decoded = await ctx.decodeAudioData(buf);
  let data;
  if (decoded.numberOfChannels === 1) {
    data = decoded.getChannelData(0);
  } else {
    data = new Float32Array(decoded.length);
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const ch = decoded.getChannelData(c);
      for (let i = 0; i < data.length; i++) data[i] += ch[i] / decoded.numberOfChannels;
    }
  }
  return { data, duration: decoded.duration };
}

/* ------------------------------------------------------------------ */
/* In-browser Whisper                                                  */
/* ------------------------------------------------------------------ */
async function getPipe(modelId, onProgress) {
  if (!tf) {
    setScoreStatus("載入語音辨識引擎…");
    tf = await import(CDN);
  }
  if (pipes[modelId]) return pipes[modelId];

  const pipe = await tf.pipeline("automatic-speech-recognition", modelId, {
    dtype: "q8",
    device: "wasm",
    progress_callback: onProgress
  });
  pipes[modelId] = pipe;
  return pipe;
}

function modelProgress(p) {
  if (!p || !p.status) return;
  if (p.status === "progress" && p.total) {
    const pct = Math.round((p.loaded / p.total) * 100);
    const friendly = String(p.file || "").replace(/^onnx\//, "").replace(/\.onnx$/, "");
    setScoreStatus("下載模型 " + friendly + " … " + pct + "%");
  } else if (p.status === "done") {
    setScoreStatus("模型載入完成，開始辨識…");
  }
}

async function transcribe(pipe, audioData) {
  const opts = {
    language: "zh",
    task: "transcribe",
    return_timestamps: "word",
    chunk_length_s: 30,
    stride_length_s: 5
  };
  try {
    const out = await pipe(audioData, opts);
    return { text: (out.text || "").trim(), chunks: out.chunks || [] };
  } catch (e) {
    const out = await pipe(audioData, { language: "zh", task: "transcribe" });
    return { text: (out.text || "").trim(), chunks: [] };
  }
}

async function runScoring() {
  const target = $("target-text").value.trim();
  if (!audioState) {
    setScoreStatus("請先上傳音檔或使用麥克風錄音。");
    return;
  }
  if (needsRetry) {
    setScoreStatus("未達 80 分，請重新錄音或上傳新的音檔。");
    return;
  }
  if (busy) return;

  busy = true;
  $("score-btn").disabled = true;
  $("score-btn").textContent = "辨識與評分中…";
  $("report").innerHTML = "";

  try {
    setScoreStatus("解碼音訊…");
    const decoded = await decodeAudio(audioState.file);
    if (decoded.duration > 180) {
      throw new Error("音檔超過 180 秒，請切成短句再評分。");
    }

    const pipe = await getPipe($("model").value, modelProgress);
    setScoreStatus("Whisper 辨識中…（在你的瀏覽器內執行，第一次會比較慢）");
    const asr = await transcribe(pipe, decoded.data);

    if (!/[\u4e00-\u9fff]/.test(asr.text)) {
      throw new Error("沒有辨識到中文語音，請確認音檔內容或重新錄音。");
    }

    let passed;
    if (target) {
      const result = window.SpeechScoring.scorePronunciation(
        target,
        asr.text,
        decoded.duration,
        asr.chunks
      );
      $("report").innerHTML = window.SpeechScoring.buildReportHTML(result);
      passed = result.overall >= 80;
    } else {
      const analysis = window.SpeechScoring.analyzeSpeech(asr.text, decoded.duration, asr.chunks);
      $("report").innerHTML = window.SpeechScoring.buildIndependentReportHTML(analysis);
      passed = analysis.fluency != null && analysis.fluency >= 80;
    }

    if (!passed) {
      needsRetry = true;
      $("score-btn").textContent = "未達 80 分，請重新錄音或上傳新音檔";
    }
    setScoreStatus("");
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    $("report").innerHTML =
      '<div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;' +
      'border-radius:14px;padding:14px 16px;font-size:.9rem">' +
      "<b>評分未完成</b><div style='margin-top:6px'>" +
      escapeHtml(msg) +
      "</div></div>";
    setScoreStatus("");
  } finally {
    busy = false;
    if (!needsRetry) {
      $("score-btn").disabled = false;
      $("score-btn").textContent = SCORE_BTN_LABEL;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Wiring                                                              */
/* ------------------------------------------------------------------ */
const EXAMPLES = {
  en: [
    "Hello, how are you?",
    "Thank you very much!",
    "Where is the bathroom?",
    "I would like a cup of coffee.",
    "See you tomorrow!"
  ],
  vi: [
    "Xin chào, bạn khỏe không?",
    "Cảm ơn bạn rất nhiều!",
    "Nhà vệ sinh ở đâu?",
    "Tôi muốn một tách cà phê.",
    "Hẹn gặp bạn ngày mai!"
  ]
};

const PLACEHOLDERS = {
  en: "e.g. Where is the train station?",
  vi: "ví dụ: Nhà vệ sinh ở đâu?",
  auto: "English or Tiếng Việt…"
};

function renderExamples(lang) {
  const key = lang === "vi" ? "vi" : "en";
  const chips = $("chips");
  chips.innerHTML = "";
  EXAMPLES[key].forEach((ex) => {
    const b = document.createElement("button");
    b.className = "chip";
    b.textContent = ex;
    b.addEventListener("click", () => {
      $("input").value = ex;
      translate();
    });
    chips.appendChild(b);
  });
  $("input").placeholder = PLACEHOLDERS[lang] || PLACEHOLDERS.en;
}

function init() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = loadVoices;
    loadVoices();
  }

  $("go").addEventListener("click", translate);
  $("replay").addEventListener("click", () => {
    const zh = $("hanzi").textContent;
    if (zh) speak(zh);
  });
  $("input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      translate();
    }
  });

  renderExamples($("source-lang").value);
  $("source-lang").addEventListener("change", () => renderExamples($("source-lang").value));

  $("audio-file").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      setAudio(file);
      e.target.value = "";
    }
  });
  $("record-btn").addEventListener("click", toggleRecord);
  $("score-btn").addEventListener("click", runScoring);
}

init();
