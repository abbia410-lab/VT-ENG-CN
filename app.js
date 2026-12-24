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
const pipelineState = {
  stage1: null,
  stage2: null,
  stage3: null,
  stage4: null
};

function setPipelineStage(activeStage, doneUpTo) {
  const pills = document.querySelectorAll("#pipeline .stage-pill");
  pills.forEach((el) => {
    const n = Number(el.dataset.stage || 0);
    el.classList.remove("active", "done");
    if (doneUpTo && n <= doneUpTo) el.classList.add("done");
    else if (n === activeStage) el.classList.add("active");
  });
}

function escapeHtml(s) {
  return window.SpeechScoring.escapeHtml(s);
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

const GEMINI_KEY_STORAGE = "vt_eng_cn_gemini_key";
let ttsAudio = null;
const ttsCache = {};

function readStoredGeminiKey() {
  try {
    return window.sessionStorage ? window.sessionStorage.getItem(GEMINI_KEY_STORAGE) || "" : "";
  } catch (e) {
    return "";
  }
}

function writeStoredGeminiKey(val) {
  try {
    if (!window.sessionStorage) return;
    if (val) window.sessionStorage.setItem(GEMINI_KEY_STORAGE, val);
    else window.sessionStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch (e) {
    /* ignore storage errors */
  }
}

function getGeminiConfig() {
  const keyEl = $("gemini-key");
  const apiKey = keyEl ? keyEl.value.trim() : "";
  return {
    apiKey,
    enterprise: $("gemini-enterprise") ? $("gemini-enterprise").checked : true,
    useTranslate: $("gemini-use-translate") ? $("gemini-use-translate").checked : true,
    useTts: $("gemini-use-tts") ? $("gemini-use-tts").checked : true,
    useCoach: $("gemini-use-coach") ? $("gemini-use-coach").checked : true,
    voiceName: ($("gemini-voice") && $("gemini-voice").value) || "Kore"
  };
}

function updateGeminiBadge() {
  const badge = $("gemini-badge");
  if (!badge) return;
  const active = Boolean(getGeminiConfig().apiKey);
  badge.textContent = active ? "Gemini 已啟用" : "本地模式";
  badge.classList.toggle("on", active);
}

function getActiveSourceLang() {
  const sel = $("source-lang").value;
  if (sel === "vi" || sel === "en") return sel;
  if (pipelineState.stage1 && pipelineState.stage1.detected_lang) {
    return pipelineState.stage1.detected_lang;
  }
  return "en";
}

/* Skill 01: trilingual-translator (+ optional Gemini 4 Hydrogen) */
async function runSkill01Translate(text, sourceLang) {
  const gemCfg = getGeminiConfig();
  if (gemCfg.apiKey && gemCfg.useTranslate && window.GeminiCoach) {
    try {
      const gem = await window.GeminiCoach.translateWithGemini(gemCfg, text, sourceLang);
      return {
        source_text: text,
        detected_lang: gem.detected_lang,
        provider: "gemini:" + gem.model,
        target_traditional: window.SpeechScoring.toTraditional(gem.target_traditional),
        normalized_simplified: window.SpeechScoring.simplify(gem.normalized_simplified),
        usage_note: gem.usage_note
      };
    } catch (e) {
      setStatus("Gemini 翻譯失敗，自動切換回本地備援翻譯…");
    }
  }

  const detectedLang = sourceLang === "auto" ? detectSource(text) : sourceLang;
  let zh;
  let provider = "mymemory";
  try {
    zh = await translateMyMemory(text, detectedLang);
  } catch (e) {
    provider = "google";
    zh = await translateGoogle(text, detectedLang);
  }
  const targetTraditional = window.SpeechScoring.toTraditional(zh);
  const normalizedSimplified = window.SpeechScoring.simplify(zh);
  return {
    source_text: text,
    detected_lang: detectedLang,
    provider,
    target_traditional: targetTraditional,
    normalized_simplified: normalizedSimplified,
    usage_note: ""
  };
}

/* Skill 02: pinyin-tts-presenter (+ optional Gemini Studio TTS) */
async function runSkill02Present(targetTraditional, normalizedSimplified, usageNote) {
  // Derive pinyin from simplified text so pinyin-pro does not pick traditional-only
  // readings (e.g. 車 -> jū).
  const sourceForPinyin = normalizedSimplified || window.SpeechScoring.simplify(targetTraditional);
  const py = toPinyin(sourceForPinyin);
  const syllables = window.SpeechScoring.syllables(sourceForPinyin);
  $("hanzi").textContent = targetTraditional;
  $("pinyin").textContent = py;
  $("pinyin").style.display = py ? "block" : "none";
  const noteEl = $("usage-note");
  if (noteEl) {
    noteEl.textContent = usageNote || "";
    noteEl.classList.toggle("hidden", !usageNote);
  }
  $("result").classList.remove("hidden");
  $("target-text").value = targetTraditional;

  const tts = await speak(targetTraditional);
  return {
    target_traditional: targetTraditional,
    pinyin_tone_marked: py,
    syllables,
    tts_available: tts.tts_available,
    selected_voice: tts.selected_voice
  };
}

async function translate() {
  if (busy) return;
  const text = $("input").value.trim();
  if (!text) {
    setStatus("Type a sentence first 🙂");
    return;
  }
  busy = true;
  $("go").disabled = true;
  setPipelineStage(1, 0);
  setStatus("Translating…");

  try {
    const s1 = await runSkill01Translate(text, $("source-lang").value);
    pipelineState.stage1 = s1;
    setPipelineStage(2, 1);

    const s2 = await runSkill02Present(s1.target_traditional, s1.normalized_simplified, s1.usage_note);
    pipelineState.stage2 = s2;
    setPipelineStage(3, 2);

    if (!s2.tts_available) {
      setStatus("此瀏覽器目前無華語語音包（TTS），仍可查看拼音並直接錄音評分。");
    } else {
      setStatus("");
    }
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
function pickPreferredVoiceIndex(voices) {
  const normLang = (v) => String(v && v.lang ? v.lang : "").toLowerCase().replace(/_/g, "-");
  const idxTw = voices.findIndex((v) => normLang(v).indexOf("zh-tw") === 0 || normLang(v).indexOf("zh-hant") === 0);
  if (idxTw >= 0) return idxTw;
  const idxCn = voices.findIndex((v) => normLang(v).indexOf("zh-cn") === 0);
  if (idxCn >= 0) return idxCn;
  return voices.length ? 0 : -1;
}

function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  const all = window.speechSynthesis.getVoices();
  zhVoices = all.filter((v) => v.lang && v.lang.toLowerCase().replace("_", "-").indexOf("zh") === 0);
  const sel = $("voice");
  sel.innerHTML = "";
  if (!zhVoices.length) {
    const o = document.createElement("option");
    o.textContent = "System default (zh-TW)";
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
  const preferredIdx = pickPreferredVoiceIndex(zhVoices);
  if (preferredIdx >= 0) sel.value = String(preferredIdx);
}

function stopCurrentAudio() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  if (ttsAudio) {
    ttsAudio.pause();
    ttsAudio = null;
  }
}

async function speak(text, rateOverride) {
  const rate = rateOverride != null ? rateOverride : parseFloat($("rate").value);
  const gemCfg = getGeminiConfig();
  stopCurrentAudio();

  if (gemCfg.apiKey && gemCfg.useTts && window.GeminiCoach) {
    try {
      const cacheKey = text + "|" + gemCfg.voiceName + "|" + (rate < 0.85 ? "slow" : "norm");
      let url = ttsCache[cacheKey];
      if (!url) {
        const res = await window.GeminiCoach.synthesizeSpeechWithGemini(gemCfg, text, {
          voiceName: gemCfg.voiceName,
          rate
        });
        url = URL.createObjectURL(new Blob([res.bytes], { type: res.mimeType }));
        ttsCache[cacheKey] = url;
      }
      ttsAudio = new Audio(url);
      ttsAudio.playbackRate = rate < 0.85 ? 0.92 : Math.max(0.75, Math.min(1.3, rate));
      await ttsAudio.play();
      return {
        tts_available: true,
        selected_voice: "Gemini (" + gemCfg.voiceName + ")"
      };
    } catch (e) {
      setStatus("Gemini TTS 暫時無法播放，改用瀏覽器內建語音。");
    }
  }

  if (!("speechSynthesis" in window)) {
    return { tts_available: false, selected_voice: null };
  }
  const u = new SpeechSynthesisUtterance(text);
  const idx = parseInt($("voice").value, 10);
  const voice = !isNaN(idx) && idx >= 0 && zhVoices[idx] ? zhVoices[idx] : null;
  if (voice) u.voice = voice;
  u.lang = voice && voice.lang ? voice.lang : "zh-TW";
  u.rate = rate;
  window.speechSynthesis.speak(u);
  return {
    tts_available: zhVoices.length > 0,
    selected_voice: voice ? voice.name : "System default"
  };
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
  preloadModel();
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
/* WebGPU runs Whisper on the graphics card, several times faster than the
   CPU (WASM) backend. It is used when the browser offers it; any failure
   falls back to WASM for the rest of the session. */
let gpuState = null; // null = unknown, true = usable, false = unavailable/broken
async function hasWebGPU() {
  if (gpuState !== null) return gpuState;
  try {
    gpuState = !!(navigator.gpu && (await navigator.gpu.requestAdapter()));
  } catch (e) {
    gpuState = false;
  }
  return gpuState;
}

const WEBGPU_DTYPE = { encoder_model: "fp32", decoder_model_merged: "q4" };

async function loadEngine() {
  if (!tf) tf = await import(CDN);
  return tf;
}

// Returns a promise for the pipeline; concurrent callers share one load.
function getPipe(modelId, onProgress) {
  const key = modelId;
  if (onProgress) progressListener = onProgress;
  if (pipes[key]) return pipes[key];
  const load = (async () => {
    await loadEngine();
    if (await hasWebGPU()) {
      try {
        const gpuPipe = await tf.pipeline("automatic-speech-recognition", modelId, {
          dtype: WEBGPU_DTYPE,
          device: "webgpu",
          progress_callback: (p) => progressListener(p)
        });
        gpuPipe._device = "webgpu";
        return gpuPipe;
      } catch (e) {
        console.warn("[Whisper] WebGPU 載入失敗，改用 CPU：", e);
        gpuState = false;
      }
    }
    const cpuPipe = await tf.pipeline("automatic-speech-recognition", modelId, {
      dtype: "q8",
      device: "wasm",
      progress_callback: (p) => progressListener(p)
    });
    cpuPipe._device = "wasm";
    return cpuPipe;
  })();
  pipes[key] = load;
  load.catch(() => { delete pipes[key]; });
  return load;
}

// Progress goes to whoever is waiting now: quiet while preloading in the
// background, the status line once the learner presses Score.
let progressListener = () => {};

// Start downloading/compiling the model while the learner records, so it is
// ready (or nearly) by the time they press Score.
function preloadModel() {
  const id = $("model").value;
  if (pipes[id]) return;
  progressListener = (p) => {
    if (p && p.status === "progress" && p.total && !busy) {
      setScoreStatus("背景預先載入模型… " + Math.round((p.loaded / p.total) * 100) + "%");
    }
  };
  getPipe(id).then(() => {
    if (!busy && /背景預先載入/.test($("score-status").textContent)) setScoreStatus("模型已就緒，錄完音即可評分。");
  }).catch(() => {});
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

async function transcribe(pipe, audioData, duration) {
  const opts = {
    language: "zh",
    task: "transcribe",
    return_timestamps: "word"
  };
  // Chunking only helps audio longer than one 30-second window.
  if (duration > 28) {
    opts.chunk_length_s = 30;
    opts.stride_length_s = 5;
  }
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
  setPipelineStage(3, 2);

  try {
    setScoreStatus("解碼音訊…");
    const decoded = await decodeAudio(audioState.file);
    if (decoded.duration > 180) {
      throw new Error("音檔超過 180 秒，請切成短句再評分。");
    }

    const modelId = $("model").value;
    if (!pipes[modelId]) setScoreStatus("載入語音辨識引擎…");
    let pipe = await getPipe(modelId, modelProgress);
    setScoreStatus("Whisper 辨識中…（" + (pipe._device === "webgpu" ? "顯示卡加速" : "CPU 運算，第一次會比較慢") + "）");
    let asr;
    try {
      asr = await transcribe(pipe, decoded.data, decoded.duration);
    } catch (e) {
      if (pipe._device !== "webgpu") throw e;
      console.warn("[Whisper] WebGPU 辨識失敗，改用 CPU：", e);
      gpuState = false;
      delete pipes[modelId];
      setScoreStatus("顯示卡加速失敗，改用 CPU 重新辨識…");
      pipe = await getPipe(modelId, modelProgress);
      asr = await transcribe(pipe, decoded.data, decoded.duration);
    }

    if (!/[\u4e00-\u9fff]/.test(asr.text)) {
      throw new Error("沒有辨識到中文語音，請確認音檔內容或重新錄音。");
    }

    const detectedLang = getActiveSourceLang();
    let passed;
    let scoreData;
    if (target) {
      /* Skill 03 + Skill 04 */
      scoreData = window.SpeechScoring.scorePronunciation(
        target,
        asr.text,
        decoded.duration,
        asr.chunks,
        { detectedLang }
      );
      pipelineState.stage3 = {
        asr_transcript: scoreData.asr_transcript,
        scores: scoreData.scores,
        alignment: scoreData.alignment,
        disclaimer: scoreData.disclaimer
      };
      pipelineState.stage4 = scoreData.feedback;
      $("report").innerHTML = window.SpeechScoring.buildReportHTML(scoreData);
      passed = scoreData.overall >= 80;
    } else {
      scoreData = window.SpeechScoring.analyzeSpeech(
        asr.text,
        decoded.duration,
        asr.chunks,
        { detectedLang }
      );
      pipelineState.stage3 = {
        asr_transcript: scoreData.asr,
        scores: { overall: scoreData.fluency, content: null, tones: null, fluency: scoreData.fluency },
        alignment: [],
        disclaimer: scoreData.disclaimer
      };
      pipelineState.stage4 = scoreData.feedback;
      $("report").innerHTML = window.SpeechScoring.buildIndependentReportHTML(scoreData);
      passed = scoreData.fluency != null && scoreData.fluency >= 80;
    }

    setPipelineStage(4, 4);
    if (window.ProgressLog) {
      const sc = target ? scoreData.scores || {} : {};
      window.ProgressLog.add({
        kind: "speech",
        zh: target,
        independent: !target,
        score: target ? scoreData.overall : scoreData.fluency,
        grade: scoreData.grade,
        content: target ? sc.content : null,
        tones: target ? sc.tones : null,
        fluency: target ? sc.fluency : scoreData.fluency,
        heard: asr.text
      });
    }
    if (!passed) {
      needsRetry = true;
      $("score-btn").textContent = "未達 80 分，請重新錄音或上傳新音檔";
    }

    const gemCfg = getGeminiConfig();
    if (gemCfg.apiKey && gemCfg.useCoach && window.GeminiCoach) {
      setScoreStatus("Gemini AI 多模態發音分析中…");
      try {
        const audioBytes = new Uint8Array(await audioState.file.arrayBuffer());
        const audioBase64 = window.GeminiCoach.bytesToBase64(audioBytes);
        scoreData.geminiCoach = await window.GeminiCoach.coachPronunciationWithGemini(gemCfg, {
          target,
          asrTranscript: asr.text,
          scores: pipelineState.stage3.scores,
          detectedLang,
          audioBase64,
          audioMimeType: audioState.file.type || "audio/webm"
        });
        $("report").innerHTML = target
          ? window.SpeechScoring.buildReportHTML(scoreData)
          : window.SpeechScoring.buildIndependentReportHTML(scoreData);
        setScoreStatus("");
      } catch (gemErr) {
        setScoreStatus("本地評分已完成；Gemini AI 指導暫時無法取得。");
      }
    } else {
      setScoreStatus("");
    }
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

  const keyInput = $("gemini-key");
  if (keyInput) {
    keyInput.value = readStoredGeminiKey();
    keyInput.addEventListener("input", () => {
      writeStoredGeminiKey(keyInput.value.trim());
      updateGeminiBadge();
    });
  }
  const clearBtn = $("gemini-clear");
  if (clearBtn && keyInput) {
    clearBtn.addEventListener("click", () => {
      keyInput.value = "";
      writeStoredGeminiKey("");
      updateGeminiBadge();
    });
  }
  updateGeminiBadge();

  $("go").addEventListener("click", translate);
  $("add-practice").addEventListener("click", () => {
    const zh = $("hanzi").textContent.trim();
    if (zh && window.PracticeStudio && window.PracticeStudio.addCustom) {
      const s1 = pipelineState.stage1 || {};
      window.PracticeStudio.addCustom(zh, s1.source_text || $("input").value.trim(), s1.detected_lang || getActiveSourceLang());
    }
  });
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
      preloadModel();
    }
  });
  $("record-btn").addEventListener("click", toggleRecord);
  // Without a graphics card (WebGPU), whisper-small is slow on the CPU, so
  // start from the lighter whisper-base; the learner can still pick another.
  hasWebGPU().then((ok) => {
    const sel = $("model");
    if (!ok && sel && sel.value === "Xenova/whisper-small") sel.value = "Xenova/whisper-base";
  });
  $("score-btn").addEventListener("click", runScoring);
  $("report").addEventListener("click", (e) => {
    const focusBtn = e.target.closest(".ps-focus-chip");
    if (focusBtn && focusBtn.dataset.char) {
      speak(focusBtn.dataset.char, 0.75);
      return;
    }
    if (e.target.closest(".ps-slow-replay")) {
      const target = $("target-text").value.trim() || $("hanzi").textContent.trim();
      if (target) speak(target, 0.75);
    }
  });
}

/* Hooks used by practice.js (multimodal 聽說讀打字 studio). */
function practiceSpeaking(zh) {
  $("target-text").value = zh;
  const sec = document.querySelector(".score-section");
  if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: "smooth", block: "start" });
  $("target-text").classList.add("flash");
  setTimeout(() => $("target-text").classList.remove("flash"), 1200);
  if (!(recorder && recorder.state === "recording")) toggleRecord();
}

window.VTApp = { speak, practiceSpeaking };

init();
