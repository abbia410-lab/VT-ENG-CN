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

  var ASR_DISCLAIMER =
    "\u6b64\u5206\u6578\u70ba\u57fa\u65bc\u700f\u89bd\u5668\u672c\u5730 Whisper ASR \u8f38\u51fa\u7684\u8ddf\u8b80\u7df4\u7fd2\u56de\u994b\uff0c\u975e\u97f3\u7d20\u5c64\u7d1a\uff08GOP\uff09\u767c\u97f3\u6e2c\u8a55\u3002";

  var TONE_LABELS = {
    "1": "\u4e00\u8072",
    "2": "\u4e8c\u8072",
    "3": "\u4e09\u8072",
    "4": "\u56db\u8072",
    "5": "\u8f15\u8072"
  };

  function toneLabel(tone) {
    return TONE_LABELS[String(tone || "")] || "";
  }

  function formatFocusLabel(item) {
    return item.char + "\uff08" + item.target_pinyin + "\uff09";
  }

  function pickFocusCharacters(chars, prioritizeSyllable) {
    var ordered = [];
    var seen = {};
    var buckets = prioritizeSyllable
      ? [["bad", "missing"], ["tone"]]
      : [["tone"], ["bad", "missing"]];

    buckets.forEach(function (statuses) {
      (chars || []).forEach(function (c) {
        if (ordered.length >= 3) return;
        if (statuses.indexOf(c.status) < 0) return;
        var key = c.char + "|" + c.pinyin + "|" + c.status;
        if (seen[key]) return;
        seen[key] = true;
        ordered.push({
          char: c.char,
          target_pinyin: c.pinyin,
          spoken_pinyin: c.spokenPinyin || "",
          target_tone: c.targetTone || "",
          spoken_tone: c.spokenTone || "",
          issue: c.status === "missing"
            ? "missing"
            : c.status === "tone"
            ? "tone_mismatch"
            : "syllable_mismatch"
        });
      });
    });
    return ordered;
  }

  function generatePracticeFeedback(r, detectedLang) {
    var lang = detectedLang === "vi" ? "vi" : "en";
    var content = Number(r.content || 0);
    var tones = Number(r.tone || 0);
    var fluency = r.fluency == null ? null : Number(r.fluency);
    var chars = r.chars || [];
    var tips = [];
    var badge = "";
    var focus = [];

    if (content < 75) {
      badge = "\u5148\u7a69\u4f4f\u5b57\u97f3\u6e05\u6670\u5ea6";
      focus = pickFocusCharacters(chars, true);
      if (focus.length) {
        tips.push(
          "\u5167\u5bb9\u6e96\u78ba\u7387\u70ba " + Math.round(content) +
          " \u5206\uff0c\u5efa\u8b70\u5148\u91cd\u9ede\u7df4\u7fd2\uff1a" +
          focus.map(formatFocusLabel).join("\u3001") +
          "\u3002\u53ef\u9ede\u64ca\u4e0b\u65b9\u5b57\u5361\u6216\u300c\u6162\u901f\u807d\u793a\u7bc4\u300d\u5148\u807d\u6e05\u767c\u97f3\u518d\u8ddf\u8b80\u3002"
        );
      } else {
        tips.push(
          "\u5167\u5bb9\u6e96\u78ba\u7387\u70ba " + Math.round(content) +
          " \u5206\uff0c\u5efa\u8b70\u5148\u653e\u6162\u8a9e\u901f\u9010\u5b57\u5ff5\u6e05\u695a\uff0c\u518d\u9010\u6b65\u9023\u6210\u6574\u53e5\u3002"
        );
      }
      if (tones < 75) {
        tips.push("\u5b57\u97f3\u7a69\u5b9a\u5f8c\uff0c\u53ef\u518d\u8f15\u5fae\u653e\u5927\u8072\u8abf\u9ad8\u4f4e\u8d77\u4f0f\u3002");
      }
    } else if (tones < 75) {
      badge = "\u97f3\u7bc0\u6e05\u6670\uff0c\u8072\u8abf\u53ef\u518d\u5fae\u8abf";
      focus = pickFocusCharacters(chars, false);
      var toneFocus = focus.filter(function (f) { return f.issue === "tone_mismatch"; });
      if (toneFocus.length) {
        var detail = toneFocus.map(function (f) {
          var tLbl = toneLabel(f.target_tone);
          var sLbl = toneLabel(f.spoken_tone);
          return f.char + "\uff08\u76ee\u6a19 " + f.target_pinyin +
            (tLbl ? " " + tLbl : "") +
            (f.spoken_pinyin ? "\uff0c\u8fa8\u8b58\u70ba " + f.spoken_pinyin + (sLbl ? " " + sLbl : "") : "") +
            "\uff09";
        }).join("\u3001");
        tips.push(
          "\u6574\u9ad4\u5b57\u97f3\u8fa8\u8b58\u5ea6\u5f88\u9ad8\uff08" + Math.round(content) +
          " \u5206\uff09\uff0c\u5efa\u8b70\u91cd\u9ede\u8abf\u6574\u8072\u8abf\uff1a" + detail + "\u3002"
        );
      } else {
        tips.push(
          "\u5b57\u97f3\u6e05\u6670\uff08" + Math.round(content) +
          " \u5206\uff09\uff0c\u5efa\u8b70\u518d\u5f37\u5316\u56db\u500b\u8072\u8abf\u7684\u9ad8\u4f4e\u8d77\u4f0f\u8f2a\u5ed3\u3002"
        );
      }
      if (lang === "vi") {
        tips.push(
          "\u8d8a\u8a9e\u5b78\u7fd2\u8005\u5c0f\u63d0\u793a\uff1a\u83ef\u8a9e\u4e00\u8072\u9700\u4fdd\u6301\u9ad8\u5e73\u3001\u56db\u8072\u4e7e\u8106\u4e0b\u964d\uff0c\u8acb\u5148\u6162\u901f\u807d\u5169\u904d\u793a\u7bc4\u8a9e\u97f3\u518d\u91cd\u9304\u3002"
        );
      } else {
        tips.push(
          "\u82f1\u8a9e\u5b78\u7fd2\u8005\u5c0f\u63d0\u793a\uff1a\u53ef\u5148\u7528\u6162\u901f\u8a9e\u97f3\u793a\u7bc4\u8ddf\u8b80\uff0c\u523b\u610f\u653e\u5927\u4e00\u8072\u9ad8\u5e73\u3001\u4e09\u8072\u4f4e\u6298\u8207\u56db\u8072\u4e0b\u964d\u7684\u97f3\u9ad8\u8b8a\u5316\u3002"
        );
      }
    } else if (fluency != null && fluency < 75) {
      badge = "\u767c\u97f3\u6e96\u78ba\uff0c\u6d41\u66a2\u5ea6\u53ef\u518d\u63d0\u5347";
      focus = pickFocusCharacters(chars, false);
      if (r.pauses > 0) {
        tips.push(
          "\u53e5\u4e2d\u5075\u6e2c\u5230 " + r.pauses +
          " \u6b21\u8f03\u9577\u505c\u9813\uff0c\u5efa\u8b70\u5148\u628a\u53e5\u5b50\u62c6\u6210 2\u20133 \u5b57\u7684\u610f\u7fa4\u7df4\u719f\uff0c\u518d\u4e00\u6c23\u9023\u8cab\u6717\u8b80\u3002"
        );
      } else if (r.rate != null && r.rate < RATE_MIN) {
        tips.push(
          "\u76ee\u524d\u8a9e\u901f\u7d04 " + r.rate.toFixed(2) +
          " \u5b57/\u79d2\u7565\u504f\u6162\uff0c\u53ef\u5617\u8a66\u7e2e\u77ed\u5b57\u8207\u5b57\u4e4b\u9593\u7684\u9593\u9694\uff0c\u8b93\u7bc0\u594f\u66f4\u81ea\u7136\u3002"
        );
      } else if (r.rate != null && r.rate > RATE_MAX) {
        tips.push(
          "\u76ee\u524d\u8a9e\u901f\u7d04 " + r.rate.toFixed(2) +
          " \u5b57/\u79d2\u7565\u504f\u5feb\uff0c\u7a0d\u5fae\u653e\u6162\u4e00\u9ede\u80fd\u8b93\u6bcf\u500b\u97f3\u7bc0\u8207\u8072\u8abf\u66f4\u98fd\u6eff\u3002"
        );
      } else {
        tips.push("\u5b57\u97f3\u8207\u8072\u8abf\u8868\u73fe\u7a69\u5b9a\uff0c\u53ef\u591a\u8ddf\u8b80\u5e7e\u6b21\u5f37\u5316\u6574\u53e5\u9023\u8cab\u611f\u3002");
      }
    } else if (content >= 85 && tones >= 85 && (fluency == null || fluency >= 85)) {
      badge = "\u8868\u73fe\u512a\u79c0\uff0c\u767c\u97f3\u81ea\u7136\u7a69\u5b9a";
      focus = pickFocusCharacters(chars, false).slice(0, 1);
      tips.push(
        "\u5167\u5bb9\u3001\u8072\u8abf\u8207\u6d41\u66a2\u5ea6\u5747\u9054 85 \u5206\u4ee5\u4e0a\uff01\u53ef\u5617\u8a66\u7528\u81ea\u7136\u5c0d\u8a71\u8a9e\u901f\u518d\u5ff5\u4e00\u6b21\uff0c\u6216\u6311\u6230\u4e0b\u4e00\u53e5\u7df4\u7fd2\u3002"
      );
    } else {
      badge = "\u6574\u9ad4\u4e0d\u932f\uff0c\u53ef\u518d\u5fae\u8abf\u7d30\u7bc0";
      var lowestIsContent = content <= tones && (fluency == null || content <= fluency);
      var lowestIsTone = tones <= content && (fluency == null || tones <= fluency);
      focus = pickFocusCharacters(chars, lowestIsContent);
      if (lowestIsContent && focus.length) {
        tips.push(
          "\u5efa\u8b70\u518d\u78ba\u8a8d " + focus.map(formatFocusLabel).join("\u3001") +
          " \u7684\u767c\u97f3\uff0c\u53ef\u8b93\u5167\u5bb9\u5206\u6578\u66f4\u9032\u4e00\u6b65\u3002"
        );
      } else if (lowestIsTone && focus.length) {
        tips.push(
          "\u5efa\u8b70\u518d\u5fae\u8abf " + focus.map(formatFocusLabel).join("\u3001") +
          " \u7684\u8072\u8abf\u8d77\u4f0f\uff0c\u80fd\u628a\u8072\u8abf\u5206\u6578\u63d0\u5347\u5230 85 \u5206\u4ee5\u4e0a\u3002"
        );
      } else {
        tips.push("\u63a5\u8fd1\u9ad8\u6a19\u8868\u73fe\uff0c\u4fdd\u6301\u7a69\u5b9a\u8a9e\u901f\u8207\u6e05\u6670\u8072\u8abf\u5373\u53ef\u66f4\u81ea\u7136\u3002");
      }
    }

    if ((r.wrong && r.wrong.length) || (r.toneErrors && r.toneErrors.length)) {
      tips.push(
        "\u5c0f\u63d0\u793a\uff1a\u7cfb\u7d71\u900f\u904e\u672c\u5730 Whisper \u8a9e\u97f3\u8f49\u6587\u5b57\u6bd4\u5c0d\u97f3\u7bc0\u8207\u8072\u8abf\uff0c\u5076\u723e\u53ef\u80fd\u53d7\u540c\u97f3\u5b57\u6216\u74b0\u5883\u97f3\u5f71\u97ff\uff0c\u9f13\u52f5\u591a\u8a66 1\u20132 \u6b21\u78ba\u8a8d\u7a69\u5b9a\u5ea6\u3002"
      );
    }

    return {
      summary_badge: badge,
      actionable_tips: tips,
      focus_characters: focus,
      ready_for_retry: true
    };
  }

  function generateStandaloneFeedback(r) {
    var fluency = r.fluency == null ? null : Number(r.fluency);
    var tips = [];
    var badge = "\u7368\u7acb\u8a9e\u97f3\u5206\u6790\u5b8c\u6210";
    if (fluency == null || r.rate == null) {
      badge = "\u8a9e\u97f3\u504f\u77ed\uff0c\u5efa\u8b70\u518d\u8a66\u4e00\u6b21";
      tips.push("\u672c\u6b21\u9304\u97f3\u6642\u9577\u8f03\u77ed\uff0c\u5efa\u8b70\u6717\u8b80\u5b8c\u6574\u53e5\u5b50\u4ee5\u53d6\u5f97\u6e96\u78ba\u7684\u8a9e\u901f\u8207\u6d41\u66a2\u5ea6\u8a55\u4f30\u3002");
    } else if (fluency >= 85) {
      badge = "\u8a9e\u901f\u8207\u7bc0\u594f\u81ea\u7136\u6d41\u66a2";
      tips.push("\u6d41\u66a2\u5ea6\u9054 " + Math.round(fluency) + " \u5206\uff0c\u82e5\u60f3\u540c\u6642\u6aa2\u67e5\u5b57\u97f3\u8207\u8072\u8abf\uff0c\u53ef\u5728\u4e0a\u65b9\u586b\u5165\u76ee\u6a19\u53e5\u5b50\u3002");
    } else {
      badge = "\u53ef\u5fae\u8abf\u8a9e\u901f\u8207\u505c\u9813\u7bc0\u594f";
      if (r.pauses > 0) {
        tips.push("\u5075\u6e2c\u5230 " + r.pauses + " \u6b21\u8f03\u9577\u505c\u9813\uff0c\u53ef\u5617\u8a66\u4ee5\u610f\u7fa4\u70ba\u55ae\u4f4d\u9023\u8cab\u6717\u8b80\u3002");
      }
      if (r.rate < RATE_MIN) {
        tips.push("\u8a9e\u901f\u7565\u6162\uff08" + r.rate.toFixed(2) + " \u5b57/\u79d2\uff09\uff0c\u5efa\u8b70\u7a0d\u5fae\u52a0\u5feb\u63a5\u8fd1\u81ea\u7136\u5c0d\u8a71\u7bc0\u594f\u3002");
      } else if (r.rate > RATE_MAX) {
        tips.push("\u8a9e\u901f\u7565\u5feb\uff08" + r.rate.toFixed(2) + " \u5b57/\u79d2\uff09\uff0c\u7a0d\u5fae\u653e\u6162\u6703\u66f4\u6e05\u6670\u3002");
      }
    }
    return {
      summary_badge: badge,
      actionable_tips: tips,
      focus_characters: [],
      ready_for_retry: true
    };
  }

  function analyzeSpeech(asrText, duration, chunks, options) {
    var opts = options || {};
    var heard = syllables(asrText);
    var st = speechStats(heard, duration, chunks);
    var fluency = st.fluency == null ? null : Math.round(st.fluency * 10) / 10;
    var out = {
      asr: toTraditional(String(asrText || "").trim()),
      syllableCount: heard.length,
      rate: st.rate == null ? null : Math.round(st.rate * 100) / 100,
      rateScore: st.rateScore == null ? null : Math.round(st.rateScore * 10) / 10,
      pauses: st.pauses,
      pauseList: st.pauseList,
      duration: duration ? Math.round(duration * 10) / 10 : null,
      speechSpan: st.speechSpan ? Math.round(st.speechSpan * 10) / 10 : null,
      fluency: fluency,
      grade: grade(fluency == null ? 0 : fluency),
      disclaimer: ASR_DISCLAIMER
    };
    out.feedback = generateStandaloneFeedback(out, opts.detectedLang);
    return out;
  }

  function scorePronunciation(targetText, asrText, duration, chunks, options) {
    var opts = options || {};
    var clean = normalize(targetText);
    var target = syllables(clean);
    var heard = syllables(asrText);
    var n = target.length;
    if (n === 0) throw new Error("\u76ee\u6a19\u53e5\u5b50\u662f\u7a7a\u7684");

    var ops = align(target.map(function (s) { return s.base; }), heard.map(function (s) { return s.base; }));
    var chars = [];
    var alignment = [];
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
        chars.push({
          char: ch,
          pinyin: t.display,
          spokenPinyin: "",
          targetTone: t.tone,
          spokenTone: "",
          status: "missing"
        });
        alignment.push({
          target_char: ch,
          target_pinyin: t.display,
          spoken_pinyin: "",
          syllable_match: false,
          tone_match: false,
          status: "missing"
        });
        missing.push(t.display);
        return;
      }
      var h = heard[hi];
      if (kind === "match") {
        matches++;
        var toneOk = t.tone === h.tone;
        if (toneOk) toneMatches++;
        else toneErrors.push([t.display, h.display]);
        chars.push({
          char: ch,
          pinyin: t.display,
          spokenPinyin: h.display,
          targetTone: t.tone,
          spokenTone: h.tone,
          status: toneOk ? "good" : "tone"
        });
        alignment.push({
          target_char: ch,
          target_pinyin: t.display,
          spoken_pinyin: h.display,
          syllable_match: true,
          tone_match: toneOk,
          status: toneOk ? "good" : "tone"
        });
      } else {
        chars.push({
          char: ch,
          pinyin: t.display,
          spokenPinyin: h.display,
          targetTone: t.tone,
          spokenTone: h.tone,
          status: "bad"
        });
        alignment.push({
          target_char: ch,
          target_pinyin: t.display,
          spoken_pinyin: h.display,
          syllable_match: false,
          tone_match: false,
          status: "bad"
        });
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

    var roundedContent = Math.round(content * 10) / 10;
    var roundedTone = Math.round(tone * 10) / 10;
    var roundedFluency = fluency == null ? null : Math.round(fluency * 10) / 10;
    var asrTraditional = toTraditional(String(asrText || "").trim());

    var result = {
      target: clean,
      asr: asrTraditional,
      asr_transcript: asrTraditional,
      chars: chars,
      alignment: alignment,
      missing: missing,
      wrong: wrong,
      toneErrors: toneErrors,
      extras: extras,
      content: roundedContent,
      tone: roundedTone,
      fluency: roundedFluency,
      overall: overall,
      scores: {
        overall: overall,
        content: roundedContent,
        tones: roundedTone,
        fluency: roundedFluency
      },
      grade: grade(overall),
      rate: rate == null ? null : Math.round(rate * 100) / 100,
      pauses: st.pauses,
      duration: duration ? Math.round(duration * 10) / 10 : null,
      speechSpan: st.speechSpan ? Math.round(st.speechSpan * 10) / 10 : null,
      disclaimer: ASR_DISCLAIMER
    };
    result.feedback = generatePracticeFeedback(result, opts.detectedLang);
    return result;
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
      '.ps-feedback{margin-top:14px;background:#fff;border:1.5px solid #fbbf24;border-radius:12px;padding:14px 16px}' +
      '.ps-fb-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}' +
      '.ps-badge{display:inline-block;background:#fef3c7;color:#92400e;border:1px solid #f59e0b;border-radius:999px;padding:4px 12px;font-size:.82rem;font-weight:700}' +
      '.ps-slow-replay{background:#fffbeb;border:1.5px solid #f59e0b;color:#7f1d1d;border-radius:999px;padding:4px 12px;font-size:.78rem;font-weight:700;cursor:pointer;font-family:inherit}' +
      '.ps-slow-replay:hover{background:#fde68a}' +
      '.ps-focus-list{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0}' +
      '.ps-focus-label{font-size:.78rem;font-weight:700;color:#7f1d1d}' +
      '.ps-focus-chip{background:#fef2f2;border:1.5px solid #f87171;color:#991b1b;border-radius:999px;padding:4px 10px;font-size:.82rem;font-weight:600;cursor:pointer;font-family:inherit}' +
      '.ps-focus-chip:hover{background:#fee2e2}' +
      '.ps-tips{margin:6px 0 0;padding-left:18px;font-size:.84rem;color:#374151;line-height:1.65}' +
      '.ps-gemini{margin-top:14px;background:linear-gradient(180deg,#fff 0%,#fef9c3 100%);border:1.5px solid #f59e0b;border-radius:12px;padding:14px 16px}' +
      '.ps-gem-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px}' +
      '.ps-gem-title{font-size:.9rem;font-weight:700;color:#7f1d1d}' +
      '.ps-gem-model{font-size:.72rem;background:#fef3c7;color:#92400e;border:1px solid #fbbf24;border-radius:999px;padding:2px 9px;font-weight:600}' +
      '.ps-gem-diag{font-size:.86rem;color:#1f2937;line-height:1.6;margin-bottom:8px}' +
      '.ps-gem-drill{margin-top:8px;background:#fffbeb;border:1px dashed #f59e0b;border-radius:8px;padding:8px 10px;font-size:.82rem;color:#92400e}' +
      '</style>';
  }

  function buildGeminiCoachHTML(coach) {
    if (!coach) return "";
    var focusHtml = "";
    if (coach.focus_characters && coach.focus_characters.length) {
      focusHtml = '<div class="ps-focus-list"><span class="ps-focus-label">AI 重點字詞：</span>' +
        coach.focus_characters.map(function (f) {
          var label = (f.char || "") + (f.target_pinyin ? " " + f.target_pinyin : "");
          return '<button type="button" class="ps-focus-chip" data-char="' + esc(f.char || "") +
            '" title="' + esc(f.tip || "") + '">' + esc(label) + " 🔊</button>";
        }).join("") + "</div>";
    }
    var tipsHtml = (coach.actionable_tips || []).map(function (tip) {
      return "<li>" + esc(tip) + "</li>";
    }).join("");
    var drillHtml = coach.practice_drill
      ? '<div class="ps-gem-drill"><b>延伸口說練習：</b>' + esc(coach.practice_drill) + "</div>"
      : "";
    return '<div class="ps-gemini">' +
      '<div class="ps-gem-head"><span class="ps-gem-title">✨ Gemini AI 發音指導 · ' +
      esc(coach.summary_badge || "") + '</span><span class="ps-gem-model">' +
      esc(coach.model || "gemini-4-hydrogen") + "</span></div>" +
      (coach.tone_diagnosis ? '<div class="ps-gem-diag">' + esc(coach.tone_diagnosis) + "</div>" : "") +
      focusHtml +
      (tipsHtml ? '<ul class="ps-tips">' + tipsHtml + "</ul>" : "") +
      drillHtml +
      "</div>";
  }

  function buildFeedbackHTML(fb, hasTarget) {
    if (!fb) return "";
    var focusHtml = "";
    if (fb.focus_characters && fb.focus_characters.length) {
      focusHtml = '<div class="ps-focus-list"><span class="ps-focus-label">\u91cd\u9ede\u5b57\u8a5e\uff08\u9ede\u64ca\u807d\u767c\u97f3\uff09\uff1a</span>' +
        fb.focus_characters.map(function (f) {
          return '<button type="button" class="ps-focus-chip" data-char="' + esc(f.char) + '">' +
            esc(f.char) + " " + esc(f.target_pinyin) + " \ud83d\udd0a</button>";
        }).join("") + "</div>";
    }
    var replayBtn = hasTarget
      ? '<button type="button" class="ps-slow-replay">\ud83d\udd0a \u6162\u901f\u807d\u793a\u7bc4</button>'
      : "";
    var tipsHtml = (fb.actionable_tips || []).map(function (tip) {
      return "<li>" + esc(tip) + "</li>";
    }).join("");
    return '<div class="ps-feedback">' +
      '<div class="ps-fb-head"><span class="ps-badge">' + esc(fb.summary_badge || "") + "</span>" +
      replayBtn + "</div>" +
      focusHtml +
      (tipsHtml ? '<ul class="ps-tips">' + tipsHtml + "</ul>" : "") +
      "</div>";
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
      buildFeedbackHTML(r.feedback, true) +
      buildGeminiCoachHTML(r.geminiCoach) +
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
      "</div>" +
      buildFeedbackHTML(r.feedback, false) +
      buildGeminiCoachHTML(r.geminiCoach) +
      "</div>";
  }

  var api = {
    normalize: normalize,
    toTraditional: toTraditional,
    simplify: simplify,
    escapeHtml: esc,
    syllables: syllables,
    scorePronunciation: scorePronunciation,
    analyzeSpeech: analyzeSpeech,
    generatePracticeFeedback: generatePracticeFeedback,
    generateStandaloneFeedback: generateStandaloneFeedback,
    buildGeminiCoachHTML: buildGeminiCoachHTML,
    buildReportHTML: buildReportHTML,
    buildIndependentReportHTML: buildIndependentReportHTML
  };

  global.SpeechScoring = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
