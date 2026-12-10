/* Unit tests for VT-ENG-CN 4-stage pipeline logic (run with macOS jsc). */

var global = globalThis;
var window = globalThis;

// Minimal deterministic mocks for OpenCC and pinyinPro so scoring.js runs offline in jsc.
var TRAD_MAP = { "热": "熱", "茶": "茶", "车": "車", "我": "我", "想": "想", "要": "要", "一": "一", "杯": "杯" };
var SIMP_MAP = { "熱": "热", "車": "車" };
var PINYIN_MAP = {
  "我": "wo3",
  "想": "xiang3",
  "要": "yao4",
  "一": "yi1",
  "杯": "bei1",
  "热": "re4",
  "惹": "re3",
  "茶": "cha2",
  "查": "cha2",
  "他": "ta1",
  "它": "ta1"
};

global.OpenCC = {
  Converter: function (opts) {
    var map = opts && opts.from === "cn" ? TRAD_MAP : SIMP_MAP;
    return function (s) {
      return String(s || "").split("").map(function (ch) { return map[ch] || ch; }).join("");
    };
  }
};

global.pinyinPro = {
  pinyin: function (text, opts) {
    var chars = Array.from(String(text || ""));
    if (opts && opts.type === "array") {
      return chars.map(function (ch) { return PINYIN_MAP[ch] || ch; });
    }
    return chars.map(function (ch) { return PINYIN_MAP[ch] || ch; }).join(" ");
  }
};

load("/Users/chingwen/.gemini/antigravity/scratch/VT-ENG-CN/scoring.js");

function assert(cond, msg) {
  if (!cond) throw new Error("ASSERTION FAILED: " + msg);
}

function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error("ASSERTION FAILED (" + msg + "): expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

var S = global.SpeechScoring;
assert(S, "SpeechScoring should be exposed");

// 1. Stage 1 helpers
assertEq(S.normalize("我想要一杯熱茶！"), "我想要一杯熱茶", "normalize strips punctuation");
assertEq(S.toTraditional("热茶"), "熱茶", "toTraditional converts simplified");
assertEq(S.simplify("熱茶"), "热茶", "simplify converts traditional");
assertEq(S.escapeHtml('<script>"a"</script>'), "&lt;script&gt;&quot;a&quot;&lt;/script&gt;", "escapeHtml escapes special chars");

// 2. Stage 2 syllables
var syls = S.syllables("我想要一杯熱茶");
assertEq(syls.length, 7, "syllables count");
assertEq(syls[5].base, "re", "syllable base");
assertEq(syls[5].tone, "4", "syllable tone");
assertEq(syls[5].display, "rè", "syllable tone mark");

// 3. Stage 3 + Stage 4: high score (>= 85 across all dimensions)
var goodChunks = [
  { timestamp: [0.0, 0.25] },
  { timestamp: [0.25, 0.55] },
  { timestamp: [0.55, 0.85] },
  { timestamp: [0.85, 1.1] },
  { timestamp: [1.1, 1.4] },
  { timestamp: [1.4, 1.7] },
  { timestamp: [1.7, 2.0] }
];
var rPerfect = S.scorePronunciation("我想要一杯熱茶", "我想要一杯热茶", 2.0, goodChunks, { detectedLang: "en" });
assertEq(rPerfect.scores.content, 100, "perfect content score");
assertEq(rPerfect.scores.tones, 100, "perfect tone score");
assertEq(rPerfect.scores.fluency, 100, "perfect fluency score");
assertEq(rPerfect.scores.overall, 100, "perfect overall score");
assertEq(rPerfect.alignment.length, 7, "alignment length");
assertEq(rPerfect.feedback.summary_badge, "表現優秀，發音自然穩定", "high score badge");
assertEq(rPerfect.feedback.focus_characters.length, 0, "no focus chars on perfect score");

// 4. Stage 4: tone weakness (< 75) with content >= 75, comparing EN vs VI tips
// Target: 熱茶 (re4 cha2) vs ASR: 惹茶 (re3 cha2) -> content 100, tones 50
var rToneEn = S.scorePronunciation("熱茶", "惹茶", 0.6, [{ timestamp: [0, 0.3] }, { timestamp: [0.3, 0.6] }], { detectedLang: "en" });
assertEq(rToneEn.scores.content, 100, "tone-test content");
assertEq(rToneEn.scores.tones, 50, "tone-test tones");
assertEq(rToneEn.feedback.summary_badge, "音節清晰，聲調可再微調", "tone-weak badge");
assertEq(rToneEn.feedback.focus_characters.length, 1, "one tone focus char");
assertEq(rToneEn.feedback.focus_characters[0].char, "熱", "focus char is 熱");
assertEq(rToneEn.feedback.focus_characters[0].issue, "tone_mismatch", "focus issue is tone_mismatch");
assert(rToneEn.feedback.actionable_tips.some(function (t) { return t.indexOf("英語學習者") >= 0; }), "EN-specific tip present");

var rToneVi = S.scorePronunciation("熱茶", "惹茶", 0.6, [{ timestamp: [0, 0.3] }, { timestamp: [0.3, 0.6] }], { detectedLang: "vi" });
assert(rToneVi.feedback.actionable_tips.some(function (t) { return t.indexOf("越語學習者") >= 0; }), "VI-specific tip present");

// 5. Stage 4: content weakness (< 75)
var rContentWeak = S.scorePronunciation("我想要一杯熱茶", "我他它", 1.0, [{ timestamp: [0, 1.0] }], { detectedLang: "en" });
assert(rContentWeak.scores.content < 75, "content < 75");
assertEq(rContentWeak.feedback.summary_badge, "先穩住字音清晰度", "content-weak badge");
assert(rContentWeak.feedback.focus_characters.length >= 1 && rContentWeak.feedback.focus_characters.length <= 3, "1-3 focus chars");
assert(rContentWeak.feedback.focus_characters.every(function (f) { return f.issue !== "tone_mismatch"; }), "prioritizes syllable/missing issues");

// 6. Stage 4: fluency weakness (< 75) with good content & tones
var pauseChunks = [
  { timestamp: [0.0, 0.4] },
  { timestamp: [1.5, 2.0] },
  { timestamp: [3.2, 3.8] },
  { timestamp: [5.0, 5.5] }
];
var rFluencyWeak = S.scorePronunciation("我想要一", "我想要一", 5.5, pauseChunks, { detectedLang: "en" });
assertEq(rFluencyWeak.scores.content, 100, "fluency-test content");
assertEq(rFluencyWeak.scores.tones, 100, "fluency-test tones");
assert(rFluencyWeak.scores.fluency < 75, "fluency < 75");
assertEq(rFluencyWeak.feedback.summary_badge, "發音準確，流暢度可再提升", "fluency-weak badge");
assert(rFluencyWeak.feedback.actionable_tips[0].indexOf("停頓") >= 0, "mentions pauses");

// 7. HTML rendering includes Stage 4 interactive elements
var html = S.buildReportHTML(rToneEn);
assert(html.indexOf("ps-feedback") >= 0, "report contains ps-feedback");
assert(html.indexOf('data-char="熱"') >= 0, "report contains clickable focus chip");
assert(html.indexOf("ps-slow-replay") >= 0, "report contains slow replay button");

// 8. Standalone analysis includes Stage 4 feedback
var solo = S.analyzeSpeech("我想要一杯热茶", 2.0, goodChunks);
assertEq(solo.fluency, 100, "standalone fluency");
assertEq(solo.feedback.summary_badge, "語速與節奏自然流暢", "standalone badge");
var soloHtml = S.buildIndependentReportHTML(solo);
assert(soloHtml.indexOf("ps-feedback") >= 0, "standalone report contains ps-feedback");

print("ALL_TESTS_PASSED");
