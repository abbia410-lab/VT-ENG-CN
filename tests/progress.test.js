/* Unit tests for progress.js (run with: node tests/progress.test.js). */
var path = require("path");
var P = require(path.join(__dirname, "..", "progress.js"));

var fails = 0;
function eq(a, b, msg) {
  if (a !== b) { fails++; console.error("FAIL " + msg + ": expected " + JSON.stringify(b) + ", got " + JSON.stringify(a)); }
  else console.log("ok  " + msg);
}

var empty = P.summarize([]);
eq(empty.score, null, "empty: no score");
eq(empty.grade, "—", "empty: no grade");
eq(empty.level.level, 1, "empty: Lv.1");

var log = [
  { time: "2026-12-01T08:00:00Z", kind: "practice", mode: "listen", zh: "你好", ok: true },
  { time: "2026-12-01T08:01:00Z", kind: "practice", mode: "read", zh: "你好", ok: false },
  { time: "2026-12-02T08:00:00Z", kind: "practice", mode: "type", zh: "謝謝", ok: true, typeScore: 100 },
  { time: "2026-12-02T08:05:00Z", kind: "practice", mode: "listen", zh: "再見", ok: true },
  { time: "2026-12-02T09:00:00Z", kind: "speech", zh: "你好", score: 90, grade: "A", content: 95, tones: 85, fluency: 90 },
  { time: "2026-12-02T09:10:00Z", kind: "speech", zh: "謝謝", score: 70, grade: "C" }
];
var s = P.summarize(log);
eq(s.accuracy, 75, "accuracy 3/4");
eq(s.speechAvg, 80, "speech average");
eq(s.speechBest, 90, "speech best");
eq(s.score, 77.5, "grade score = 50/50 mix");
eq(s.grade, "C", "grade C");
eq(s.days, 2, "two practice days");
eq(s.level.xp, 10 + 2 + 10 + 10 + 14 + 12, "xp");
eq(s.level.level, 2, "Lv.2 at 58 XP");
eq(P.summarize(log.slice(0, 4)).score, 75, "practice only score");
eq(P.levelFor(1200).title, "達人", "top level");

var csv = P.toCSV(log, { name: "Lan" });
eq(csv.charCodeAt(0), 0xfeff, "csv BOM");
eq(csv.trim().split("\r\n").length, 7, "csv rows + header");
eq(/90 分（A）/.test(csv), true, "csv speech result");
eq(P.toCSV([{ kind: "practice", mode: "type", zh: "a,b", ok: false, answer: 'x"y' }]).indexOf('"x""y"') > 0, true, "csv escaping");

var txt = P.summaryText(log, { name: "Lan" });
eq(/等級分數：77.5 分（C 級）/.test(txt), true, "summary has grade");
eq(/Lan/.test(txt), true, "summary has name");
eq(/<script>/.test(P.reportHTML([{ kind: "practice", mode: "read", zh: "<script>", ok: true }], {})), false, "report escapes html");
var m = P.mailtoURL("t@x.edu", log, { name: "Lan" });
eq(m.indexOf("mailto:t@x.edu?subject="), 0, "mailto address");

var e = P.add({ kind: "practice", mode: "listen", zh: "你好", ok: true });
eq(P.load().length, 1, "add stores (memory fallback)");
eq(typeof e.time, "string", "add stamps time");

if (fails) { console.error(fails + " failed"); process.exit(1); }
console.log("all passed");
