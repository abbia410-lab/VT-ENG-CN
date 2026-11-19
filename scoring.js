/*
 * Mandarin pronunciation scoring for the browser.
 *
 * Compares a Whisper transcript with a target sentence:
 *   content - syllable (pinyin base) alignment accuracy
 *   tones   - tone accuracy on aligned syllables
 *   fluency - speaking rate and long pauses
 *
 * Exposed as window.SpeechScoring; also exports for Node-based tests.
 */
(function (global) {
  "use strict";

  var RATE_MIN = 2.5;
  var RATE_MAX = 5.5;
  var KEEP_RE = /[^\u3400-\u4dbf\u4e00-\u9fffA-Za-z0-9]/g;
  var TONE_RE = /^([A-Za-z\u00fc\u00dcvV]+)([0-5])$/;

  var _simplifier = null;
  var _traditionalizer = null;

  function toTraditional(text) {
    if (!global.OpenCC || !global.OpenCC.Converter) return text;
    try {
      if (!_traditionalizer) _traditionalizer = global.OpenCC.Converter({ from: "cn", to: "twp" });
      return _traditionalizer(String(text || ""));
    } catch (e) {
      return text;
    }
  }

  function simplify(text) {
    if (!global.OpenCC || !global.OpenCC.Converter) return text;
    try {
      if (!_simplifier) _simplifier = global.OpenCC.Converter({ from: "tw", to: "cn" });
      return _simplifier(String(text || ""));
    } catch (e) {
      return text;
    }
  }

  var TONE_TABLE = {
    a: ["\u0101", "\u00e1", "\u01ce", "\u00e0"],
    e: ["\u0113", "\u00e9", "\u011b", "\u00e8"],
    i: ["\u012b", "\u00ed", "\u01d0", "\u00ec"],
    o: ["\u014d", "\u00f3", "\u01d2", "\u00f2"],
    u: ["\u016b", "\u00fa", "\u01d4", "\u00f9"],
    "\u00fc": ["\u01d6", "\u01d8", "\u01da", "\u01dc"]
  };

  function normalize(text) {
    return String(text || "").replace(KEEP_RE, "");
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function splitTone(syl) {
    var m = TONE_RE.exec(String(syl || "").trim());
    if (!m) return { base: String(syl || "").toLowerCase(), tone: "" };
    return { base: m[1].toLowerCase(), tone: m[2] };
  }

  function toToneMark(syl) {
    var m = /^([A-Za-z\u00fc\u00dc]+)([0-5])$/.exec(String(syl || ""));
    if (!m) return syl;
    var base = m[1];
    var tone = parseInt(m[2], 10);
    if (!tone || tone === 5) return base;
    var lower = base.toLowerCase();
    var idx = -1;
    if (lower.indexOf("a") >= 0) idx = lower.indexOf("a");
    else if (lower.indexOf("o") >= 0) idx = lower.indexOf("o");
    else if (lower.indexOf("e") >= 0) idx = lower.indexOf("e");
    else {
      for (var i = lower.length - 1; i >= 0; i--) {
        if ("iu\u00fc".indexOf(lower[i]) >= 0) { idx = i; break; }
      }
    }
    if (idx < 0) return base;
    var ch = base[idx];
    var table = TONE_TABLE[ch.toLowerCase()];
    if (!table) return base;
    var marked = table[tone - 1];
    if (ch === ch.toUpperCase()) marked = marked.toUpperCase();
    return base.slice(0, idx) + marked + base.slice(idx + 1);
  }

  function syllables(text) {
    var clean = simplify(normalize(text));
    if (!clean || !global.pinyinPro) return [];
    var raw;
    try {
      raw = global.pinyinPro.pinyin(clean, {
        toneType: "num",
        type: "array",
        nonZh: "consecutive"
      });
    } catch (e) {
      raw = [];
    }
    if (!Array.isArray(raw)) raw = [String(raw)];
    if (raw.length !== clean.length) {
      raw = Array.from(clean).map(function (ch) {
        try {
          var one = global.pinyinPro.pinyin(ch, { toneType: "num", type: "array" });
          return Array.isArray(one) && one.length ? one[0] : ch;
        } catch (e) {
          return ch;
        }
      });
    }
    return raw.map(function (syl) {
      var parts = splitTone(syl);
      return { raw: syl, base: parts.base, tone: parts.tone, display: toToneMark(syl) };
    });
  }

  function align(target, heard) {
    var n = target.length;
    var m = heard.length;
    var dp = [];
    for (var i = 0; i <= n; i++) {
      dp.push(new Array(m + 1).fill(0));
      dp[i][0] = i;
    }
    for (var j = 1; j <= m; j++) dp[0][j] = j;
    for (var r = 1; r <= n; r++) {
      for (var c = 1; c <= m; c++) {
        var cost = target[r - 1] === heard[c - 1] ? 0 : 1;
        dp[r][c] = Math.min(dp[r - 1][c] + 1, dp[r][c - 1] + 1, dp[r - 1][c - 1] + cost);
      }
    }
    var ops = [];
    var x = n;
    var y = m;
    while (x > 0 || y > 0) {
      if (x > 0 && y > 0) {
        var c2 = target[x - 1] === heard[y - 1] ? 0 : 1;
        if (dp[x][y] === dp[x - 1][y - 1] + c2) {
          ops.push([c2 === 0 ? "match" : "sub", x - 1, y - 1]);
          x--;
          y--;
          continue;
        }
      }
      if (x > 0 && dp[x][y] === dp[x - 1][y] + 1) {
        ops.push(["del", x - 1, null]);
        x--;
      } else {
        ops.push(["ins", null, y - 1]);
        y--;
      }
    }
    return ops.reverse();
  }

  function rateScore(rate) {
    if (!rate || rate <= 0) return null;
    if (rate >= RATE_MIN && rate <= RATE_MAX) return 100;
    if (rate < RATE_MIN) return Math.max(35, 100 - (RATE_MIN - rate) * 22);
    return Math.max(35, 100 - (rate - RATE_MAX) * 14);
  }

  function pauseStats(chunks) {
    var spans = [];
    (chunks || []).forEach(function (ch) {
      var ts = ch && ch.timestamp;
      if (!ts || ts[0] == null || ts[1] == null || ts[1] <= ts[0]) return;
      spans.push([Number(ts[0]), Number(ts[1])]);
    });
    spans.sort(function (a, b) { return a[0] - b[0]; });
    var pauses = [];
    for (var i = 1; i < spans.length; i++) {
      var gap = spans[i][0] - spans[i - 1][1];
      if (gap >= 0.45) pauses.push([Math.round(spans[i - 1][1] * 100) / 100, Math.round(gap * 100) / 100]);
    }
    return { count: pauses.length, list: pauses, spans: spans };
  }

  function grade(score) {
    if (score >= 90) return "A";
    if (score >= 80) return "B";
    if (score >= 70) return "C";
    if (score >= 60) return "D";
    return "E";
  }

  function speechStats(heard, duration, chunks) {
    var pstats = pauseStats(chunks);
    var speechSpan = null;
    if (pstats.spans.length) {
      var start = pstats.spans[0][0];
      var end = pstats.spans[0][1];
      pstats.spans.forEach(function (s) {
        if (s[0] < start) start = s[0];
        if (s[1] > end) end = s[1];
      });
      speechSpan = end - start;
    } else if (duration) {
      speechSpan = duration;
    }

    var rate = heard.length && speechSpan > 0.3 ? heard.length / speechSpan : null;
    var rs = rateScore(rate);
    var fluency = null;
    if (rs != null) {
      var pauseScore = Math.max(35, 100 - 16 * pstats.count);
      fluency = 0.72 * rs + 0.28 * pauseScore;
    }
    return {
      pauses: pstats.count,
      pauseList: pstats.list,
      speechSpan: speechSpan,
      rate: rate,
      rateScore: rs,
      fluency: fluency
    };
  }

  function analyzeSpeech(asrText, duration, chunks) {
    var heard = syllables(asrText);
    var st = speechStats(heard, duration, chunks);
    var fluency = st.fluency == null ? null : Math.round(st.fluency * 10) / 10;
    return {
      asr: toTraditional(String(asrText || "").trim()),
      syllableCount: heard.length,
      rate: st.rate == null ? null : Math.round(st.rate * 100) / 100,
      rateScore: st.rateScore == null ? null : Math.round(st.rateScore * 10) / 10,
      pauses: st.pauses,
      pauseList: st.pauseList,
      duration: duration ? Math.round(duration * 10) / 10 : null,
      speechSpan: st.speechSpan ? Math.round(st.speechSpan * 10) / 10 : null,
      fluency: fluency,
      grade: grade(fluency == null ? 0 : fluency)
    };
  }

  function scorePronunciation(targetText, asrText, duration, chunks) {
    var clean = normalize(targetText);
    var target = syllables(clean);
    var heard = syllables(asrText);
    var n = target.length;
    if (n === 0) throw new Error("\u76ee\u6a19\u53e5\u5b50\u662f\u7a7a\u7684");

    var ops = align(target.map(function (s) { return s.base; }), heard.map(function (s) { return s.base; }));
    var chars = [];
    var missing = [];
    var wrong = [];
    var toneErrors = [];
    var extras = [];
    var matches = 0;
    var toneMatches = 0;

    ops.forEach(function (op) {
      var kind = op[0], ti = op[1], hi = op[2];
      if (kind === "ins") {
        if (hi != null) extras.push(heard[hi].display);
        return;
      }
      var t = target[ti];
      var ch = clean[ti] || "";
      if (kind === "del") {
        chars.push({ char: ch, pinyin: t.display, status: "missing" });
        missing.push(t.display);
        return;
      }
      var h = heard[hi];
      if (kind === "match") {
        matches++;
        if (t.tone === h.tone) {
          toneMatches++;
          chars.push({ char: ch, pinyin: t.display, status: "good" });
        } else {
          chars.push({ char: ch, pinyin: t.display, status: "tone" });
          toneErrors.push([t.display, h.display]);
        }
      } else {
        chars.push({ char: ch, pinyin: t.display, status: "bad" });
        wrong.push([t.display, h.display]);
      }
    });

    var content = (100 * matches) / n;
    var tone = (100 * toneMatches) / n;

    var st = speechStats(heard, duration, chunks);
    var fluency = st.fluency;
    var rate = st.rate;

    var overall = fluency == null
      ? 0.68 * content + 0.32 * tone
      : 0.55 * content + 0.25 * tone + 0.2 * fluency;
    overall = Math.round(Math.max(0, Math.min(100, overall)) * 10) / 10;

    return {
      target: clean,
      asr: toTraditional(String(asrText || "").trim()),
      chars: chars,
      missing: missing,
      wrong: wrong,
      toneErrors: toneErrors,
      extras: extras,
      content: Math.round(content * 10) / 10,
      tone: Math.round(tone * 10) / 10,
      fluency: fluency == null ? null : Math.round(fluency * 10) / 10,
      overall: overall,
      grade: grade(overall),
      rate: rate == null ? null : Math.round(rate * 100) / 100,
      pauses: st.pauses,
      duration: duration ? Math.round(duration * 10) / 10 : null,
      speechSpan: st.speechSpan ? Math.round(st.speechSpan * 10) / 10 : null
    };
  }

  function scoreColor(v) {
    if (v >= 85) return "#16a34a";
    if (v >= 70) return "#d97706";
    if (v >= 50) return "#ea580c";
    return "#dc2626";
  }

  function bar(label, value, hint) {
    var html = '<div class="ps-row"><div class="ps-lab">' + esc(label) + "</div>";
    if (value == null) {
      html += '<div class="ps-track"><div class="ps-fill" style="width:0%;background:#9ca3af"></div></div>' +
        '<div class="ps-val">--</div></div>';
    } else {
      html += '<div class="ps-track"><div class="ps-fill" style="width:' + Math.round(value) +
        "%;background:" + scoreColor(value) + '"></div></div>' +
        '<div class="ps-val">' + Math.round(value) + "</div></div>";
    }
    if (hint) html += '<div class="ps-hint">' + esc(hint) + "</div>";
    return html;
  }

  function reportStyles(color) {
    return '' +
      '<style>' +
      '.ps-card{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans TC",sans-serif;color:#1f2937;background:#fffbeb;border:1px solid #fde68a;border-radius:16px;padding:18px 20px;text-align:left}' +
      '.ps-top{display:flex;align-items:center;gap:18px;flex-wrap:wrap}' +
      '.ps-score{width:92px;height:92px;border-radius:50%;background:' + color + ';color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 10px 24px rgba(0,0,0,.18);flex:none}' +
      '.ps-score b{font-size:2rem;line-height:1}' +
      '.ps-score span{font-size:.75rem;opacity:.9;margin-top:4px}' +
      '.ps-title{font-size:1.05rem;font-weight:700;color:#7f1d1d}' +
      '.ps-sub{font-size:.82rem;color:#92400e;margin-top:4px}' +
      '.ps-chips{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 6px}' +
      '.ps-chip{display:inline-flex;align-items:center;gap:6px;border:1.5px solid;border-radius:12px;padding:7px 10px;font-size:1.25rem;font-weight:600}' +
      '.ps-chip small{font-size:.72rem;font-weight:500;opacity:.85}' +
      '.ps-chip i{font-style:normal;font-size:.8rem;opacity:.8}' +
      '.ps-row{display:flex;align-items:center;gap:10px;margin-top:10px}' +
      '.ps-lab{width:52px;font-size:.82rem;color:#7f1d1d;font-weight:600;flex:none}' +
      '.ps-track{flex:1;height:10px;background:#fde68a;border-radius:999px;overflow:hidden}' +
      '.ps-fill{height:100%;border-radius:999px;transition:width .35s ease}' +
      '.ps-val{width:34px;text-align:right;font-size:.82rem;font-weight:700;color:#374151;flex:none}' +
      '.ps-hint{font-size:.72rem;color:#9a3412;margin:2px 0 0 62px}' +
      '.ps-notes{margin:14px 0 0;padding-left:18px;font-size:.86rem;color:#374151;line-height:1.7}' +
      '.ps-meta{display:flex;gap:18px;flex-wrap:wrap;margin-top:12px;font-size:.78rem;color:#92400e}' +
      '.ps-meta b{color:#7f1d1d}' +
      '.ps-asr{margin-top:12px;background:#fff;border:1px dashed #fbbf24;border-radius:10px;padding:10px 12px;font-size:.84rem;color:#374151}' +
      '.ps-asr span{color:#9a3412}' +
      '.ps-transcript{margin:14px 0 0;background:#fff;border:2px solid #fbbf24;border-radius:12px;padding:14px 16px;font-size:1.25rem;line-height:1.6;color:#7f1d1d;font-weight:600;word-break:break-all}' +
      '.ps-retry{margin:14px 0 0;background:#fef2f2;border:2px solid #fca5a5;color:#991b1b;border-radius:12px;padding:12px 14px;font-size:.95rem;font-weight:700;text-align:center;line-height:1.5}' +
      '.ps-pass{margin:14px 0 0;background:#f0fdf4;border:2px solid #86efac;color:#166534;border-radius:12px;padding:10px 14px;font-size:.9rem;font-weight:700;text-align:center}' +
      '</style>';
  }

  function buildReportHTML(r) {
    var color = scoreColor(r.overall);
    var colors = {
      good: ["#dcfce7", "#166534", "#16a34a", ""],
      tone: ["#fef3c7", "#92400e", "#d97706", "\u25d0"],
      bad: ["#fee2e2", "#991b1b", "#dc2626", "\u2717"],
      missing: ["#f3f4f6", "#6b7280", "#9ca3af", "\u2013"]
    };
    var chips = r.chars.map(function (c) {
      var col = colors[c.status];
      return '<span class="ps-chip" style="background:' + col[0] + ";color:" + col[1] +
        ";border-color:" + col[2] + '">' + esc(c.char) + "<small>" + esc(c.pinyin) +
        "</small><i>" + col[3] + "</i></span>";
    }).join("");

    var notes = [];
    if (r.missing.length) notes.push("<li><b>\u6f0f\u8b80\uff1a</b>" + esc(r.missing.join("\u3001")) + "</li>");
    if (r.wrong.length) {
      notes.push("<li><b>\u8b80\u97f3\u4e0d\u7b26\uff1a</b>" + esc(r.wrong.slice(0, 8).map(function (p) {
        return p[0] + "\u2192" + p[1];
      }).join("\u3001")) + "</li>");
    }
    if (r.toneErrors.length) {
      notes.push("<li><b>\u8072\u8abf\uff1a</b>" + esc(r.toneErrors.slice(0, 8).map(function (p) {
        return p[0] + "\uff08\u8fa8\u8b58\u70ba " + p[1] + "\uff09";
      }).join("\u3001")) + "</li>");
    }
    if (r.extras.length) {
      notes.push("<li><b>\u591a\u8b80\uff1a</b>" + esc(r.extras.slice(0, 8).join("\u3001")) + "</li>");
    }
    if (!notes.length) notes.push("<li>\u5b57\u8a5e\u8207\u8072\u8abf\u90fd\u5c0d\u5f97\u5f88\u6e96\uff0c\u7e7c\u7e8c\u4fdd\u6301\uff01</li>");

    var rateTxt = r.rate ? r.rate.toFixed(2) + " \u5b57/\u79d2" : "--";
    if (r.rate) {
      if (r.rate < RATE_MIN) rateTxt += "\uff08\u504f\u6162\uff09";
      else if (r.rate > RATE_MAX) rateTxt += "\uff08\u504f\u5feb\uff09";
      else rateTxt += "\uff08\u9069\u4e2d\uff09";
    }
    var durationTxt = r.duration ? r.duration.toFixed(1) + " \u79d2" : "--";
    var spanTxt = r.speechSpan ? r.speechSpan.toFixed(1) + " \u79d2" : "--";

    return reportStyles(color) +
      '<div class="ps-card">' +
      '<div class="ps-top"><div class="ps-score"><b>' + Math.round(r.overall) + '</b><span>' + esc(r.grade) + ' \u7d1a</span></div>' +
      '<div><div class="ps-title">\u8a9e\u97f3\u8a55\u5206\u7d50\u679c</div>' +
      '<div class="ps-sub">\u76ee\u6a19\uff1a' + esc(r.target) + "</div></div></div>" +
      (r.overall >= 80
        ? '<div class="ps-pass">\u2705 \u901a\u904e\uff0880 \u5206\u4ee5\u4e0a\uff09</div>'
        : '<div class="ps-retry">\u274c \u672a\u9054 80 \u5206\uff0c\u8acb\u518d\u5ff5\u4e00\u6b21\uff01\u8acb\u91cd\u65b0\u9304\u97f3\u6216\u4e0a\u50b3\u65b0\u7684\u97f3\u6a94\u3002</div>') +
      '<div class="ps-chips">' + chips + "</div>" +
      bar("\u5167\u5bb9", r.content, "\u7da0\uff1d\u6b63\u78ba \u00b7 \u9ec3\uff1d\u8072\u8abf\u4e0d\u540c \u00b7 \u7d05\uff1d\u8b80\u97f3\u4e0d\u540c \u00b7 \u7070\uff1d\u6f0f\u8b80") +
      bar("\u8072\u8abf", r.tone, "") +
      bar("\u6d41\u66a2", r.fluency, "\u8a9e\u901f " + rateTxt + (r.pauses ? " \u00b7 \u505c\u9813 " + r.pauses + " \u6b21" : "")) +
      '<ul class="ps-notes">' + notes.join("") + "</ul>" +
      '<div class="ps-meta">' +
      "<span>\u97f3\u6a94\u9577\u5ea6 <b>" + durationTxt + "</b></span>" +
      "<span>\u6709\u6548\u8a9e\u97f3 <b>" + spanTxt + "</b></span>" +
      "<span>\u8a9e\u901f <b>" + esc(rateTxt) + "</b></span>" +
      "<span>\u505c\u9813 <b>" + r.pauses + " \u6b21</b></span>" +
      "</div>" +
      '<div class="ps-asr">Whisper \u8fa8\u8b58\uff1a<span>' + esc(r.asr || "\uff08\u6c92\u6709\u8fa8\u8b58\u5230\u8a9e\u97f3\uff09") + "</span></div>" +
      "</div>";
  }

  function buildIndependentReportHTML(r) {
    var hasScore = r.fluency != null;
    var color = hasScore ? scoreColor(r.fluency) : "#9ca3af";
    var rateTxt = r.rate ? r.rate.toFixed(2) + " \u5b57/\u79d2" : "--";
    if (r.rate) {
      if (r.rate < RATE_MIN) rateTxt += "\uff08\u504f\u6162\uff09";
      else if (r.rate > RATE_MAX) rateTxt += "\uff08\u504f\u5feb\uff09";
      else rateTxt += "\uff08\u9069\u4e2d\uff09";
    }
    var longest = 0;
    (r.pauseList || []).forEach(function (p) {
      if (p[1] > longest) longest = p[1];
    });

    var notes = [];
    if (r.rate == null) {
      notes.push("<li>\u8a9e\u97f3\u592a\u77ed\uff0c\u7121\u6cd5\u4f30\u7b97\u8a9e\u901f\u3002</li>");
    } else if (r.rate < RATE_MIN) {
      notes.push("<li>\u8a9e\u901f\u504f\u6162\uff0c\u53ef\u4ee5\u5617\u8a66\u66f4\u81ea\u7136\u5730\u9023\u8cab\u6717\u8b80\u3002</li>");
    } else if (r.rate > RATE_MAX) {
      notes.push("<li>\u8a9e\u901f\u504f\u5feb\uff0c\u653e\u6162\u4e00\u9ede\u6703\u66f4\u6e05\u695a\u3002</li>");
    } else {
      notes.push("<li>\u8a9e\u901f\u9069\u4e2d\uff0c\u7bc0\u594f\u5f88\u81ea\u7136\u3002</li>");
    }
    if (r.pauses) {
      notes.push("<li>\u6709 " + r.pauses + " \u6b21\u8f03\u9577\u505c\u9813\uff0c\u6700\u9577 " + longest.toFixed(2) + " \u79d2\u3002</li>");
    } else {
      notes.push("<li>\u6c92\u6709\u660e\u986f\u7684\u9577\u505c\u9813\u3002</li>");
    }
    notes.push("<li>\u672a\u8a2d\u5b9a\u76ee\u6a19\u53e5\uff1a\u53ea\u63d0\u4f9b\u8f49\u9304\u8207\u6d41\u66a2\u5ea6\uff1b\u586b\u5165\u76ee\u6a19\u53e5\u5f8c\u53ef\u8a55\u5167\u5bb9\u8207\u8072\u8abf\u3002</li>");

    var durationTxt = r.duration ? r.duration.toFixed(1) + " \u79d2" : "--";
    var spanTxt = r.speechSpan ? r.speechSpan.toFixed(1) + " \u79d2" : "--";

    return reportStyles(color) +
      '<div class="ps-card">' +
      '<div class="ps-top"><div class="ps-score"><b>' +
      (hasScore ? Math.round(r.fluency) : "--") + "</b><span>" +
      (hasScore ? "\u6d41\u66a2 " + esc(r.grade) : "\u6d41\u66a2") + "</span></div>" +
      '<div><div class="ps-title">\u7368\u7acb\u8a9e\u97f3\u5206\u6790</div>' +
      '<div class="ps-sub">\u672a\u8a2d\u5b9a\u76ee\u6a19\u53e5 \u00b7 \u50c5\u8a55\u4f30\u6d41\u66a2\u5ea6</div></div></div>' +
      (r.fluency != null && r.fluency >= 80
        ? '<div class="ps-pass">\u2705 \u901a\u904e\uff0880 \u5206\u4ee5\u4e0a\uff09</div>'
        : '<div class="ps-retry">\u274c \u672a\u9054 80 \u5206\uff0c\u8acb\u518d\u5ff5\u4e00\u6b21\uff01\u8acb\u91cd\u65b0\u9304\u97f3\u6216\u4e0a\u50b3\u65b0\u7684\u97f3\u6a94\u3002</div>') +
      '<div class="ps-transcript">' + esc(r.asr || "\uff08\u6c92\u6709\u8fa8\u8b58\u5230\u8a9e\u97f3\uff09") + "</div>" +
      bar("\u6d41\u66a2", r.fluency, "\u8a9e\u901f " + rateTxt + (r.pauses ? " \u00b7 \u505c\u9813 " + r.pauses + " \u6b21" : "")) +
      bar("\u8a9e\u901f", r.rateScore, "") +
      '<ul class="ps-notes">' + notes.join("") + "</ul>" +
      '<div class="ps-meta">' +
      "<span>\u97f3\u6a94\u9577\u5ea6 <b>" + durationTxt + "</b></span>" +
      "<span>\u6709\u6548\u8a9e\u97f3 <b>" + spanTxt + "</b></span>" +
      "<span>\u97f3\u7bc0\u6578 <b>" + r.syllableCount + "</b></span>" +
      "<span>\u505c\u9813 <b>" + r.pauses + " \u6b21</b></span>" +
      "</div></div>";
  }

  var api = {
    normalize: normalize,
    syllables: syllables,
    scorePronunciation: scorePronunciation,
    analyzeSpeech: analyzeSpeech,
    buildReportHTML: buildReportHTML,
    buildIndependentReportHTML: buildIndependentReportHTML
  };

  global.SpeechScoring = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
