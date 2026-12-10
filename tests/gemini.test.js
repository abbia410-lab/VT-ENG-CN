/* Unit tests for gemini.js and GeminiCoach report rendering (run with macOS jsc). */

var global = globalThis;
var window = globalThis;

load("/Users/chingwen/.gemini/antigravity/scratch/VT-ENG-CN/scoring.js");
load("/Users/chingwen/.gemini/antigravity/scratch/VT-ENG-CN/gemini.js");

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERTION FAILED: " + msg);
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error("ASSERTION FAILED (" + msg + "): expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

var G = global.GeminiCoach;
var S = global.SpeechScoring;
assert(G, "GeminiCoach should be exposed");
assertEq(G.MODEL_GENERAL, "gemini-4-hydrogen", "uses gemini-4-hydrogen");
assertEq(G.MODEL_TTS, "gemini-3.8-flash-tts", "uses gemini-3.8-flash-tts");

// 1. Base64 & WAV helper tests
var raw = new Uint8Array([1, 2, 3, 4]);
var b64 = G.bytesToBase64(raw);
var back = G.base64ToBytes(b64);
assertEq(back.length, 4, "base64 roundtrip length");
assertEq(back[2], 3, "base64 roundtrip byte");

var pcm = new Uint8Array([0, 0, 1, 0, 2, 0, 3, 0]);
var wav = G.pcm16ToWavBytes(pcm, 24000);
assertEq(wav.length, 52, "WAV header + PCM length");
assert(G.isWavBytes(wav), "wrapped PCM is valid RIFF/WAVE");
assert(!G.isWavBytes(pcm), "raw PCM is not RIFF/WAVE");

// 2. Client construction (Express Mode vs standard API key)
var capturedOpts = [];
function FakeGenAI(opts) {
  capturedOpts.push(opts);
  this.models = {
    generateContent: function (req) {
      if (req.model === "gemini-3.8-flash-tts") {
        assertEq(req.config.responseModalities[0], "AUDIO", "TTS modality AUDIO");
        assertEq(req.config.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Puck", "TTS voiceName");
        return Promise.resolve({
          candidates: [{
            content: {
              parts: [{
                inlineData: {
                  data: G.bytesToBase64(pcm),
                  mimeType: "audio/L16;rate=24000"
                }
              }]
            }
          }]
        });
      }
      if (Array.isArray(req.contents)) {
        assertEq(req.model, "gemini-4-hydrogen", "coach uses gemini-4-hydrogen");
        assertEq(req.contents[1].inlineData.mimeType, "audio/webm", "passes audio inlineData");
        return Promise.resolve({
          text: JSON.stringify({
            summary_badge: "聲調輪廓進步中",
            tone_diagnosis: "「熱」的四聲下降還不夠果斷。",
            actionable_tips: ["先重聽一次慢速示範", "四聲從高音快速降到底"],
            practice_drill: "熱茶 vs 惹茶",
            focus_characters: [{ char: "熱", target_pinyin: "rè", tip: "四聲重降" }]
          })
        });
      }
      assertEq(req.model, "gemini-4-hydrogen", "translate uses gemini-4-hydrogen");
      return Promise.resolve({
        text: JSON.stringify({
          detected_lang: "vi",
          target_traditional: "我想要一杯熱茶。",
          normalized_simplified: "我想要一杯热茶。",
          usage_note: "點飲料時常用「我想要一杯…」。"
        })
      });
    }
  };
}

var fakeSdkLoader = function () {
  return Promise.resolve({ GoogleGenAI: FakeGenAI });
};

var c1 = G.createClient({ GoogleGenAI: FakeGenAI }, { apiKey: "test-key", enterprise: true });
assertEq(capturedOpts[0].enterprise, true, "express mode sets enterprise: true");
assertEq(capturedOpts[0].apiKey, "test-key", "apiKey passed");

var c2 = G.createClient({ GoogleGenAI: FakeGenAI }, { apiKey: "test-key-2", enterprise: false });
assertEq(capturedOpts[1].enterprise, undefined, "standard mode omits enterprise");

// 3. Async SDK workflows
var done = false;
Promise.all([
  G.translateWithGemini({ apiKey: "k", sdkLoader: fakeSdkLoader }, "Tôi muốn một tách trà nóng.", "auto"),
  G.synthesizeSpeechWithGemini({ apiKey: "k", sdkLoader: fakeSdkLoader }, "我想要一杯熱茶。", { voiceName: "Puck", rate: 0.75 }),
  G.coachPronunciationWithGemini({ apiKey: "k", sdkLoader: fakeSdkLoader }, {
    target: "我想要一杯熱茶",
    asrTranscript: "我想要一杯惹茶",
    scores: { content: 100, tones: 85, fluency: 90, overall: 94 },
    detectedLang: "vi",
    audioBase64: G.bytesToBase64(raw),
    audioMimeType: "audio/webm"
  })
]).then(function (results) {
  var tr = results[0];
  var tts = results[1];
  var coach = results[2];

  assertEq(tr.detected_lang, "vi", "Gemini detected vi");
  assertEq(tr.target_traditional, "我想要一杯熱茶。", "Gemini traditional output");
  assertEq(tr.usage_note, "點飲料時常用「我想要一杯…」。", "Gemini usage note");

  assert(G.isWavBytes(tts.bytes), "Gemini TTS converts PCM16 to valid WAV");
  assertEq(tts.mimeType, "audio/wav", "Gemini TTS returns audio/wav");

  assertEq(coach.summary_badge, "聲調輪廓進步中", "Gemini coach badge");
  assertEq(coach.focus_characters.length, 1, "Gemini coach focus char");

  var html = S.buildGeminiCoachHTML(coach);
  assert(html.indexOf("ps-gemini") >= 0, "renders ps-gemini card");
  assert(html.indexOf("gemini-4-hydrogen") >= 0, "shows model label");
  assert(html.indexOf("熱茶 vs 惹茶") >= 0, "shows practice drill");

  var xssHtml = S.buildGeminiCoachHTML({
    summary_badge: "<img src=x onerror=alert(1)>",
    tone_diagnosis: "<script>bad</script>",
    actionable_tips: ["<b>tip</b>"],
    practice_drill: "<svg>",
    focus_characters: [{ char: "\"熱\"", target_pinyin: "rè", tip: "x" }]
  });
  assert(xssHtml.indexOf("<script>") < 0 && xssHtml.indexOf("<img") < 0, "escapes HTML in Gemini output");

  done = true;
  print("GEMINI_TESTS_PASSED");
}).catch(function (err) {
  print("ERROR: " + (err && err.stack ? err.stack : err));
  throw err;
});

if (typeof drainMicrotasks === "function") drainMicrotasks();
if (!done) throw new Error("Async Gemini tests did not complete");
