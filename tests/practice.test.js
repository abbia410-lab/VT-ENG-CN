/* Unit tests for practice.js (run with: node tests/practice.test.js). */
var path = typeof require !== "undefined" ? require("path") : null;
var P = require(path.join(__dirname, "..", "practice.js"));

var fails = 0;
function eq(a, b, msg) {
  if (a !== b) { fails++; console.error("FAIL " + msg + ": expected " + JSON.stringify(b) + ", got " + JSON.stringify(a)); }
  else console.log("ok  " + msg);
}

// Fake pinyin for 我想喝熱茶 (simplified 我想喝热茶)
var PY = { "我": ["wo", "3", "wǒ"], "想": ["xiang", "3", "xiǎng"], "喝": ["he", "1", "hē"], "热": ["re", "4", "rè"], "熱": ["re", "4", "rè"], "茶": ["cha", "2", "chá"], "女": ["nv", "3", "nǚ"] };
var deps = {
  simplify: function (s) { return String(s).replace(/熱/g, "热"); },
  syllables: function (s) {
    return Array.from(s).filter(function (c) { return PY[c]; }).map(function (c) {
      return { raw: PY[c][0] + PY[c][1], base: PY[c][0], tone: PY[c][1], display: PY[c][2] };
    });
  }
};
var T = "我想喝熱茶。";

eq(P.checkTyping(T, "我想喝熱茶", deps).correct, true, "hanzi exact (traditional)");
eq(P.checkTyping(T, "我想喝热茶！", deps).correct, true, "hanzi simplified + punctuation");
var h = P.checkTyping(T, "我想喝冷茶", deps);
eq(h.correct, false, "hanzi wrong char");
eq(h.score, 80, "hanzi score 4/5");
eq(h.units[3].ok, false, "hanzi unit 4 marked wrong");

eq(P.checkTyping(T, "wo xiang he re cha", deps).correct, true, "pinyin no tones, spaced");
eq(P.checkTyping(T, "woxianghecha", deps).correct, false, "pinyin missing syllable");
eq(P.checkTyping(T, "woxiangherecha", deps).correct, true, "pinyin unspaced");
eq(P.checkTyping(T, "wo3 xiang3 he1 re4 cha2", deps).correct, true, "pinyin tone numbers");
eq(P.checkTyping(T, "wǒ xiǎng hē rè chá", deps).correct, true, "pinyin tone marks");
var t = P.checkTyping(T, "wo3 xiang3 he1 re4 cha4", deps);
eq(t.correct, false, "wrong tone detected");
eq(t.tonesRight, 4, "4 tones right");
eq(t.units[4].baseOk, true, "base ok on wrong tone");
eq(P.checkTyping("女", "nü3", deps).correct, true, "ü handled");
eq(P.checkTyping("女", "nv", deps).correct, true, "v for ü");
eq(P.checkTyping(T, "  ", deps).mode, "empty", "empty input");

// Options: answer included, 4 distinct scenes
var card = P.DECK[0];
var opts = P.pickOptions(P.DECK, card, 4);
eq(opts.length, 4, "4 options");
eq(opts.some(function (c) { return c.id === card.id; }), true, "answer in options");
var mains = {}; opts.forEach(function (c) { mains[c.scene[0]] = 1; });
eq(Object.keys(mains).length, 4, "distinct pictures");

// Illustrations and custom cards
var svg = P.illustrationSVG(card);
eq(svg.indexOf("<svg") === 0 && svg.indexOf("👋") > 0, true, "svg contains scene emoji");
eq(P.illustrationSVG({ id: "x", zh: "<b>", en: "\"><script>", scene: ["<"], bg: ["#fff", "#000"], ground: "#000" }).indexOf("<script>"), -1, "svg escapes text");
var cc = P.makeCustomCard("我要喝咖啡", "I want coffee", "en");
eq(cc.scene[0], "☕", "custom card keyword scene");
eq(cc.en, "I want coffee", "custom gloss en");
eq(P.makeCustomCard("你好", "Xin chào", "vi").vi, "Xin chào", "custom gloss vi");
eq(P.DECK.every(function (c) { return c.zh && c.en && c.vi && c.scene.length === 3; }), true, "deck complete");

if (fails) { console.error(fails + " failed"); process.exit(1); }
console.log("all passed");
