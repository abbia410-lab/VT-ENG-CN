/*
 * Optional Gemini API integration following google/skills `gemini-api` conventions:
 *   - Unified SDK: @google/genai (loaded lazily from ESM CDN in browser)
 *   - General & multimodal model: gemini-4-hydrogen
 *   - TTS model: gemini-3.8-flash-tts
 *
 * Exposed as window.GeminiCoach; also exports for Node/jsc tests.
 */
(function (global) {
  "use strict";

  var GENAI_CDN = "https://cdn.jsdelivr.net/npm/@google/genai/+esm";
  var MODEL_GENERAL = "gemini-4-hydrogen";
  var MODEL_TTS = "gemini-3.8-flash-tts";
  var _sdkPromise = null;

  function defaultLoadSdk() {
    if (!_sdkPromise) {
      _sdkPromise = import(GENAI_CDN);
    }
    return _sdkPromise;
  }

  function createClient(sdk, config) {
    if (!sdk || !sdk.GoogleGenAI) {
      throw new Error("無法載入 @google/genai SDK");
    }
    var apiKey = String((config && config.apiKey) || "").trim();
    if (!apiKey) {
      throw new Error("請先輸入 Gemini API Key");
    }
    var opts = { apiKey: apiKey };
    if (!config || config.enterprise !== false) {
      opts.enterprise = true;
    }
    return new sdk.GoogleGenAI(opts);
  }

  async function getClient(config) {
    var loader = (config && config.sdkLoader) || defaultLoadSdk;
    var sdk = await loader();
    return createClient(sdk, config);
  }

  function parseJsonResponse(text) {
    var raw = String(text || "").trim();
    if (!raw) throw new Error("Gemini 回傳內容為空");
    var cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    return JSON.parse(cleaned);
  }

  function base64ToBytes(b64) {
    var clean = String(b64 || "").replace(/\s+/g, "");
    if (typeof global.atob === "function") {
      var bin = global.atob(clean);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var len = clean.length;
    var pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
    var bytes = new Uint8Array(((len * 3) >> 2) - pad);
    var p = 0;
    for (var j = 0; j < len; j += 4) {
      var e1 = chars.indexOf(clean[j]);
      var e2 = chars.indexOf(clean[j + 1]);
      var e3 = chars.indexOf(clean[j + 2]);
      var e4 = chars.indexOf(clean[j + 3]);
      var n = (e1 << 18) | (e2 << 12) | ((e3 & 63) << 6) | (e4 & 63);
      bytes[p++] = (n >> 16) & 255;
      if (e3 >= 0 && clean[j + 2] !== "=") bytes[p++] = (n >> 8) & 255;
      if (e4 >= 0 && clean[j + 3] !== "=") bytes[p++] = n & 255;
    }
    return bytes;
  }

  function bytesToBase64(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof global.btoa === "function") {
      var chunk = 0x8000;
      var parts = [];
      for (var i = 0; i < u8.length; i += chunk) {
        parts.push(String.fromCharCode.apply(null, u8.subarray(i, i + chunk)));
      }
      return global.btoa(parts.join(""));
    }
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var out = "";
    for (var j = 0; j < u8.length; j += 3) {
      var a = u8[j];
      var b = j + 1 < u8.length ? u8[j + 1] : 0;
      var c = j + 2 < u8.length ? u8[j + 2] : 0;
      var n = (a << 16) | (b << 8) | c;
      out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] +
        (j + 1 < u8.length ? chars[(n >> 6) & 63] : "=") +
        (j + 2 < u8.length ? chars[n & 63] : "=");
    }
    return out;
  }

  function isWavBytes(bytes) {
    return bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
  }

  function pcm16ToWavBytes(pcmBytes, sampleRate) {
    var rate = sampleRate || 24000;
    var dataLen = pcmBytes.length;
    var wav = new Uint8Array(44 + dataLen);
    var view = new DataView(wav.buffer);
    function writeAscii(offset, str) {
      for (var i = 0; i < str.length; i++) wav[offset + i] = str.charCodeAt(i);
    }
    writeAscii(0, "RIFF");
    view.setUint32(4, 36 + dataLen, true);
    writeAscii(8, "WAVE");
    writeAscii(12, "fmt ");
    view.setUint32(16, 16, true);       // PCM fmt chunk size
    view.setUint16(20, 1, true);        // PCM format
    view.setUint16(22, 1, true);        // mono
    view.setUint32(24, rate, true);     // sample rate
    view.setUint32(28, rate * 2, true); // byte rate
    view.setUint16(32, 2, true);        // block align
    view.setUint16(34, 16, true);       // bits per sample
    writeAscii(36, "data");
    view.setUint32(40, dataLen, true);
    wav.set(pcmBytes, 44);
    return wav;
  }

  function parseSampleRate(mimeType) {
    var m = /rate=(\d+)/i.exec(String(mimeType || ""));
    return m ? parseInt(m[1], 10) : 24000;
  }

  function extractAudioFromResponse(response) {
    var candidates = (response && response.candidates) || [];
    for (var i = 0; i < candidates.length; i++) {
      var parts = (candidates[i].content && candidates[i].content.parts) || [];
      for (var j = 0; j < parts.length; j++) {
        var inline = parts[j].inlineData || parts[j].inline_data;
        if (inline && inline.data) {
          var rawBytes = typeof inline.data === "string"
            ? base64ToBytes(inline.data)
            : new Uint8Array(inline.data);
          var mime = String(inline.mimeType || inline.mime_type || "audio/wav");
          var wavBytes = isWavBytes(rawBytes)
            ? rawBytes
            : pcm16ToWavBytes(rawBytes, parseSampleRate(mime));
          return { bytes: wavBytes, mimeType: "audio/wav" };
        }
      }
    }
    throw new Error("Gemini TTS 未回傳音訊資料");
  }

  async function translateWithGemini(config, text, sourceLang) {
    var ai = await getClient(config);
    var langHint = sourceLang === "vi"
      ? "Vietnamese (vi)"
      : sourceLang === "en"
      ? "English (en)"
      : "auto-detect English (en) or Vietnamese (vi)";

    var prompt =
      "Translate the learner input into natural spoken Mandarin Chinese.\n" +
      "Source language: " + langHint + ".\n" +
      "Return ONLY valid JSON with fields:\n" +
      '- "detected_lang": "en" or "vi"\n' +
      '- "target_traditional": natural Taiwanese Mandarin (繁體中文)\n' +
      '- "normalized_simplified": Simplified Chinese equivalent (簡體中文)\n' +
      '- "usage_note": 1 concise Traditional Chinese tip explaining tone/context for the learner\n\n' +
      "Input: " + JSON.stringify(String(text || ""));

    var res = await ai.models.generateContent({
      model: MODEL_GENERAL,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            detected_lang: { type: "STRING" },
            target_traditional: { type: "STRING" },
            normalized_simplified: { type: "STRING" },
            usage_note: { type: "STRING" }
          },
          required: ["detected_lang", "target_traditional", "normalized_simplified"]
        }
      }
    });

    var parsed = parseJsonResponse(res && res.text);
    if (!parsed.target_traditional) {
      throw new Error("Gemini 翻譯回傳缺少 target_traditional");
    }
    return {
      detected_lang: parsed.detected_lang === "vi" ? "vi" : "en",
      target_traditional: String(parsed.target_traditional).trim(),
      normalized_simplified: String(parsed.normalized_simplified || parsed.target_traditional).trim(),
      usage_note: String(parsed.usage_note || "").trim(),
      model: MODEL_GENERAL
    };
  }

  async function synthesizeSpeechWithGemini(config, text, options) {
    var opts = options || {};
    var ai = await getClient(config);
    var voiceName = opts.voiceName || "Kore";
    var rate = opts.rate != null ? Number(opts.rate) : 0.9;
    var style = rate < 0.85
      ? "clear, slow, articulate Mandarin pronunciation for a language learner"
      : "natural, warm, clear Mandarin pronunciation";

    var res = await ai.models.generateContent({
      model: MODEL_TTS,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: String(text || "").trim(),
              speechMetadata: { style: style }
            }
          ]
        }
      ],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voiceName }
          }
        }
      }
    });

    var audio = extractAudioFromResponse(res);
    return {
      bytes: audio.bytes,
      mimeType: audio.mimeType,
      voiceName: voiceName,
      model: MODEL_TTS
    };
  }

  async function coachPronunciationWithGemini(config, params) {
    var ai = await getClient(config);
    var langLabel = params.detectedLang === "vi" ? "Vietnamese (vi)" : "English (en)";
    var scoreSummary = params.scores
      ? "Content: " + params.scores.content + ", Tones: " + params.scores.tones + ", Fluency: " + params.scores.fluency + ", Overall: " + params.scores.overall
      : "Standalone speech";

    var prompt =
      "You are a supportive Mandarin pronunciation coach for a " + langLabel + " learner.\n" +
      "Listen to the attached learner audio and compare it with the target sentence.\n" +
      "Target sentence (Traditional): " + (params.target || "(none - standalone)") + "\n" +
      "Local Whisper ASR transcript: " + (params.asrTranscript || "") + "\n" +
      "Local 3D scores: " + scoreSummary + "\n\n" +
      "Respond in Traditional Chinese (繁體中文) as JSON with:\n" +
      '- "summary_badge": short 6-14 char encouraging badge\n' +
      '- "tone_diagnosis": 1-2 sentences analyzing actual tone contour, initials/finals, and rhythm from the audio\n' +
      '- "actionable_tips": array of 2-3 specific, low-anxiety practice tips\n' +
      '- "practice_drill": 1 short follow-up drill (e.g. a contrast pair or chunked rhythm)\n' +
      '- "focus_characters": array of up to 3 objects { "char", "target_pinyin", "tip" }';

    var res = await ai.models.generateContent({
      model: MODEL_GENERAL,
      contents: [
        prompt,
        {
          inlineData: {
            data: params.audioBase64,
            mimeType: params.audioMimeType || "audio/webm"
          }
        }
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            summary_badge: { type: "STRING" },
            tone_diagnosis: { type: "STRING" },
            actionable_tips: { type: "ARRAY", items: { type: "STRING" } },
            practice_drill: { type: "STRING" },
            focus_characters: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  char: { type: "STRING" },
                  target_pinyin: { type: "STRING" },
                  tip: { type: "STRING" }
                }
              }
            }
          },
          required: ["summary_badge", "tone_diagnosis", "actionable_tips"]
        }
      }
    });

    var parsed = parseJsonResponse(res && res.text);
    return {
      summary_badge: String(parsed.summary_badge || "Gemini AI 語音指導"),
      tone_diagnosis: String(parsed.tone_diagnosis || ""),
      actionable_tips: Array.isArray(parsed.actionable_tips) ? parsed.actionable_tips.map(String) : [],
      practice_drill: String(parsed.practice_drill || ""),
      focus_characters: Array.isArray(parsed.focus_characters) ? parsed.focus_characters.slice(0, 3) : [],
      model: MODEL_GENERAL
    };
  }

  var api = {
    MODEL_GENERAL: MODEL_GENERAL,
    MODEL_TTS: MODEL_TTS,
    createClient: createClient,
    base64ToBytes: base64ToBytes,
    bytesToBase64: bytesToBase64,
    isWavBytes: isWavBytes,
    pcm16ToWavBytes: pcm16ToWavBytes,
    translateWithGemini: translateWithGemini,
    synthesizeSpeechWithGemini: synthesizeSpeechWithGemini,
    coachPronunciationWithGemini: coachPronunciationWithGemini
  };

  global.GeminiCoach = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
