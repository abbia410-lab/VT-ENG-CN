/*
 * Multimodal practice studio: 聽 Listen · 說 Speak · 讀 Read · 打字 Type.
 *
 * Every card pairs Chinese text with an illustration (an inline SVG scene),
 * the learner's own language (English / Vietnamese), audio (TTS) and, for
 * speaking, the in-browser Whisper scorer from app.js.
 *
 * Pure logic (deck, illustration SVG, typing checker, quiz options) is
 * exported for Node tests; the DOM part only runs in a browser.
 * Exposed as window.PracticeStudio.
 */
(function (global) {
  "use strict";

  /* ---------------------------------------------------------------- */
  /* Deck: illustrated sentences                                       */
  /* ---------------------------------------------------------------- */
  // scene: [main emoji, accent emoji, accent emoji], bg: [top, bottom], ground colour
  var DECK = [
    { id: "hello", zh: "你好，你好嗎？", en: "Hello, how are you?", vi: "Xin chào, bạn khỏe không?",
      scene: ["👋", "😊", "💬"], bg: ["#fde68a", "#fca5a5"], ground: "#f59e0b", topic: "打招呼" },
    { id: "thanks", zh: "非常感謝你！", en: "Thank you very much!", vi: "Cảm ơn bạn rất nhiều!",
      scene: ["🙏", "💐", "✨"], bg: ["#fbcfe8", "#f9a8d4"], ground: "#db2777", topic: "禮貌" },
    { id: "toilet", zh: "洗手間在哪裡？", en: "Where is the bathroom?", vi: "Nhà vệ sinh ở đâu?",
      scene: ["🚻", "❓", "👉"], bg: ["#bfdbfe", "#93c5fd"], ground: "#2563eb", topic: "問路" },
    { id: "coffee", zh: "我想要一杯咖啡。", en: "I would like a cup of coffee.", vi: "Tôi muốn một tách cà phê.",
      scene: ["☕", "🥐", "😋"], bg: ["#fed7aa", "#d6a77a"], ground: "#92400e", topic: "點餐" },
    { id: "tomorrow", zh: "明天見！", en: "See you tomorrow!", vi: "Hẹn gặp bạn ngày mai!",
      scene: ["👋", "📅", "🌅"], bg: ["#fde68a", "#fdba74"], ground: "#ea580c", topic: "道別" },
    { id: "station", zh: "火車站在哪裡？", en: "Where is the train station?", vi: "Ga tàu hỏa ở đâu?",
      scene: ["🚆", "🧭", "🗺️"], bg: ["#a7f3d0", "#6ee7b7"], ground: "#047857", topic: "問路" },
    { id: "fruit", zh: "我喜歡吃水果。", en: "I like eating fruit.", vi: "Tôi thích ăn trái cây.",
      scene: ["🍎", "🍌", "🍇"], bg: ["#d9f99d", "#bef264"], ground: "#4d7c0f", topic: "飲食" },
    { id: "weather", zh: "今天天氣很好。", en: "The weather is nice today.", vi: "Hôm nay trời đẹp.",
      scene: ["☀️", "🌤️", "🌳"], bg: ["#bae6fd", "#7dd3fc"], ground: "#16a34a", topic: "天氣" },
    { id: "price", zh: "這個多少錢？", en: "How much is this?", vi: "Cái này bao nhiêu tiền?",
      scene: ["💰", "🛍️", "🏷️"], bg: ["#fef08a", "#fde047"], ground: "#a16207", topic: "購物" },
    { id: "student", zh: "我是學生。", en: "I am a student.", vi: "Tôi là học sinh.",
      scene: ["🧑‍🎓", "📚", "🎒"], bg: ["#ddd6fe", "#c4b5fd"], ground: "#6d28d9", topic: "自我介紹" },
    { id: "tea", zh: "我想喝熱茶。", en: "I want to drink hot tea.", vi: "Tôi muốn uống trà nóng.",
      scene: ["🍵", "♨️", "🫖"], bg: ["#d1fae5", "#a7f3d0"], ground: "#065f46", topic: "點餐" },
    { id: "cat", zh: "我的貓很可愛。", en: "My cat is very cute.", vi: "Con mèo của tôi rất dễ thương.",
      scene: ["🐱", "💕", "🧶"], bg: ["#fce7f3", "#fbcfe8"], ground: "#be185d", topic: "生活" },
    { id: "doctor", zh: "我要去看醫生。", en: "I need to see a doctor.", vi: "Tôi cần đi khám bác sĩ.",
      scene: ["🏥", "🩺", "🤒"], bg: ["#e0f2fe", "#bae6fd"], ground: "#0369a1", topic: "看病" },
    { id: "slow", zh: "請說慢一點。", en: "Please speak more slowly.", vi: "Làm ơn nói chậm một chút.",
      scene: ["🐢", "🗣️", "👂"], bg: ["#ecfccb", "#d9f99d"], ground: "#3f6212", topic: "課堂" }
  ];

  // Keyword → scene for sentences the learner translates themselves.
  var KEYWORD_SCENES = [
    [/coffee|cà phê/i, ["☕", "🥐", "😋"]],
    [/tea|trà/i, ["🍵", "♨️", "🫖"]],
    [/water|nước/i, ["💧", "🥤", "😊"]],
    [/eat|food|rice|ăn|cơm/i, ["🍚", "🥢", "😋"]],
    [/fruit|apple|banana|trái cây|táo|chuối/i, ["🍎", "🍌", "🍇"]],
    [/train|station|ga|tàu/i, ["🚆", "🧭", "🗺️"]],
    [/bus|xe buýt/i, ["🚌", "🚏", "🧭"]],
    [/taxi|car|xe/i, ["🚕", "🛣️", "🧭"]],
    [/airport|plane|fly|sân bay|máy bay/i, ["✈️", "🧳", "🛫"]],
    [/hotel|khách sạn/i, ["🏨", "🛏️", "🔑"]],
    [/bathroom|toilet|restroom|nhà vệ sinh/i, ["🚻", "❓", "👉"]],
    [/hospital|doctor|sick|bệnh viện|bác sĩ|ốm/i, ["🏥", "🩺", "🤒"]],
    [/money|price|how much|buy|tiền|bao nhiêu|mua/i, ["💰", "🛍️", "🏷️"]],
    [/school|student|teacher|study|learn|trường|học/i, ["🧑‍🎓", "📚", "🎒"]],
    [/weather|sun|rain|trời|mưa|nắng/i, ["☀️", "🌧️", "🌈"]],
    [/cat|mèo/i, ["🐱", "💕", "🧶"]],
    [/dog|chó/i, ["🐶", "🦴", "💕"]],
    [/thank|cảm ơn/i, ["🙏", "💐", "✨"]],
    [/hello|hi\b|chào/i, ["👋", "😊", "💬"]],
    [/tomorrow|bye|see you|mai|tạm biệt/i, ["👋", "📅", "🌅"]],
    [/love|yêu/i, ["❤️", "🥰", "✨"]],
    [/phone|điện thoại/i, ["📱", "☎️", "💬"]],
    [/home|house|nhà/i, ["🏠", "🛋️", "🌳"]],
    [/work|job|làm việc/i, ["💼", "🏢", "💻"]],
    [/friend|bạn bè/i, ["🧑‍🤝‍🧑", "😊", "🎉"]]
  ];

  var CUSTOM_PALETTES = [
    { bg: ["#fde68a", "#fca5a5"], ground: "#b91c1c" },
    { bg: ["#bfdbfe", "#c4b5fd"], ground: "#4338ca" },
    { bg: ["#bbf7d0", "#a5f3fc"], ground: "#0f766e" }
  ];

  function hashStr(s) {
    var h = 0;
    s = String(s || "");
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function guessScene(text) {
    var t = String(text || "");
    for (var i = 0; i < KEYWORD_SCENES.length; i++) {
      if (KEYWORD_SCENES[i][0].test(t)) return KEYWORD_SCENES[i][1].slice();
    }
    return ["💬", "🀄", "✨"];
  }

  function makeCustomCard(zh, sourceText, sourceLang) {
    var pal = CUSTOM_PALETTES[hashStr(zh) % CUSTOM_PALETTES.length];
    var card = {
      id: "custom-" + hashStr(zh),
      zh: String(zh || "").trim(),
      en: "",
      vi: "",
      scene: guessScene(sourceText + " " + zh),
      bg: pal.bg.slice(),
      ground: pal.ground,
      topic: "我的句子",
      custom: true
    };
    if (sourceLang === "vi") card.vi = sourceText;
    else card.en = sourceText;
    return card;
  }

  /* ---------------------------------------------------------------- */
  /* Illustration: inline SVG scene                                    */
  /* ---------------------------------------------------------------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function illustrationSVG(card, opts) {
    opts = opts || {};
    var gid = "g" + hashStr(card.id + (opts.suffix || ""));
    var sc = card.scene || ["💬", "", ""];
    var label = opts.label != null ? opts.label : "";
    return (
      '<svg class="pr-illu" viewBox="0 0 200 140" role="img" aria-label="' + esc(label || card.en || card.vi || card.zh) + '">' +
      "<defs><linearGradient id=\"" + gid + "\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\">" +
      '<stop offset="0" stop-color="' + esc(card.bg[0]) + '"/><stop offset="1" stop-color="' + esc(card.bg[1]) + '"/>' +
      "</linearGradient></defs>" +
      '<rect width="200" height="140" rx="16" fill="url(#' + gid + ')"/>' +
      '<circle cx="168" cy="26" r="14" fill="#ffffff" opacity=".55"/>' +
      '<path d="M0 112 Q50 96 100 108 T200 104 V140 H0 Z" fill="' + esc(card.ground) + '" opacity=".35"/>' +
      '<ellipse cx="100" cy="114" rx="40" ry="7" fill="#000" opacity=".12"/>' +
      '<text x="100" y="98" text-anchor="middle" font-size="66">' + esc(sc[0]) + "</text>" +
      (sc[1] ? '<text x="34" y="52" text-anchor="middle" font-size="30">' + esc(sc[1]) + "</text>" : "") +
      (sc[2] ? '<text x="164" y="100" text-anchor="middle" font-size="28">' + esc(sc[2]) + "</text>" : "") +
      "</svg>"
    );
  }

  /* ---------------------------------------------------------------- */
  /* Quiz helpers                                                       */
  /* ---------------------------------------------------------------- */
  function shuffle(arr, rand) {
    rand = rand || Math.random;
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  // Returns `count` cards: the answer plus distractors with distinct scenes.
  function pickOptions(deck, answer, count, rand) {
    count = count || 4;
    var seen = {};
    seen[answer.scene[0]] = true;
    var pool = shuffle(deck.filter(function (c) { return c.id !== answer.id; }), rand);
    var out = [answer];
    for (var i = 0; i < pool.length && out.length < count; i++) {
      if (seen[pool[i].scene[0]]) continue;
      seen[pool[i].scene[0]] = true;
      out.push(pool[i]);
    }
    return shuffle(out, rand);
  }

  /* ---------------------------------------------------------------- */
  /* Typing checker (漢字 or 拼音)                                       */
  /* ---------------------------------------------------------------- */
  var HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;
  var MARKS = {
    "ā": ["a", 1], "á": ["a", 2], "ǎ": ["a", 3], "à": ["a", 4],
    "ē": ["e", 1], "é": ["e", 2], "ě": ["e", 3], "è": ["e", 4],
    "ī": ["i", 1], "í": ["i", 2], "ǐ": ["i", 3], "ì": ["i", 4],
    "ō": ["o", 1], "ó": ["o", 2], "ǒ": ["o", 3], "ò": ["o", 4],
    "ū": ["u", 1], "ú": ["u", 2], "ǔ": ["u", 3], "ù": ["u", 4],
    "ǖ": ["v", 1], "ǘ": ["v", 2], "ǚ": ["v", 3], "ǜ": ["v", 4], "ü": ["v", 0]
  };

  function hanOnly(text) {
    return Array.from(String(text || "")).filter(function (ch) { return HAN_RE.test(ch); });
  }

  function normBase(b) {
    return String(b || "").toLowerCase().replace(/ü|u:/g, "v");
  }

  // Turns typed pinyin into [{ch, tone, sep}] where sep marks a syllable boundary.
  function lexPinyin(input) {
    var out = [];
    var chars = Array.from(String(input || "").toLowerCase().replace(/u:/g, "v"));
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i];
      if (MARKS[ch]) {
        out.push({ ch: MARKS[ch][0], tone: MARKS[ch][1] || 0 });
      } else if (/[a-z]/.test(ch)) {
        out.push({ ch: ch, tone: 0 });
      } else if (/[1-5]/.test(ch)) {
        out.push({ digit: Number(ch) });
      } else {
        out.push({ sep: true });
      }
    }
    return out;
  }

  /*
   * Greedily matches the typed pinyin against the expected syllables.
   * Tones are optional: when a learner types a tone (mark or number) it is
   * checked, otherwise only the syllable base is checked.
   */
  function checkPinyin(expected, input) {
    var toks = lexPinyin(input);
    var p = 0;
    function skipSep() {
      while (p < toks.length && (toks[p].sep || toks[p].digit)) p++;
    }
    var units = [];
    var tonesTyped = 0;
    var tonesRight = 0;
    for (var s = 0; s < expected.length; s++) {
      var exp = expected[s];
      var base = normBase(exp.base);
      var expTone = Number(exp.tone) || 5;
      skipSep();
      var got = "";
      var tone = 0;
      var q = p;
      while (q < toks.length && got.length < base.length && toks[q].ch) {
        got += toks[q].ch;
        if (toks[q].tone) tone = toks[q].tone;
        q++;
      }
      var baseOk = got === base;
      if (!baseOk) {
        // Resync: consume up to the next separator if the learner used them.
        q = p;
        got = "";
        while (q < toks.length && toks[q].ch) {
          got += toks[q].ch;
          if (toks[q].tone) tone = toks[q].tone;
          q++;
          if (got.length >= base.length + 3) break;
        }
      }
      if (q < toks.length && toks[q].digit) {
        tone = toks[q].digit;
        q++;
      }
      p = q;
      var toneOk = null;
      if (tone) {
        tonesTyped++;
        toneOk = tone === expTone || (tone === 5 && expTone === 5);
        if (toneOk) tonesRight++;
      }
      units.push({
        expected: exp.display || exp.raw || base,
        got: got,
        ok: baseOk && toneOk !== false,
        baseOk: baseOk,
        toneOk: toneOk
      });
    }
    skipSep();
    var extra = p < toks.length;
    var right = units.filter(function (u) { return u.ok; }).length;
    return {
      mode: "pinyin",
      units: units,
      extra: extra,
      score: expected.length ? Math.round((right / expected.length) * 100) : 0,
      correct: right === expected.length && !extra,
      tonesTyped: tonesTyped,
      tonesRight: tonesRight
    };
  }

  function checkHanzi(target, input, simplify) {
    simplify = simplify || function (s) { return s; };
    var exp = hanOnly(target);
    var expS = hanOnly(simplify(exp.join("")));
    var got = hanOnly(simplify(hanOnly(input).join("")));
    var units = exp.map(function (ch, i) {
      return { expected: ch, got: got[i] || "", ok: got[i] === expS[i] };
    });
    var right = units.filter(function (u) { return u.ok; }).length;
    return {
      mode: "hanzi",
      units: units,
      extra: got.length > exp.length,
      score: exp.length ? Math.round((right / exp.length) * 100) : 0,
      correct: right === exp.length && got.length === exp.length
    };
  }

  // deps: { simplify(text), syllables(text) } — SpeechScoring in the browser.
  function checkTyping(target, input, deps) {
    deps = deps || {};
    var text = String(input || "").trim();
    if (!text) return { mode: "empty", units: [], score: 0, correct: false };
    if (HAN_RE.test(text)) return checkHanzi(target, text, deps.simplify);
    var sylls = deps.syllables ? deps.syllables(target) : [];
    return checkPinyin(sylls, text);
  }

  var api = {
    DECK: DECK,
    guessScene: guessScene,
    makeCustomCard: makeCustomCard,
    illustrationSVG: illustrationSVG,
    pickOptions: pickOptions,
    shuffle: shuffle,
    lexPinyin: lexPinyin,
    checkPinyin: checkPinyin,
    checkHanzi: checkHanzi,
    checkTyping: checkTyping
  };

  global.PracticeStudio = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  /* ---------------------------------------------------------------- */
  /* Browser UI                                                         */
  /* ---------------------------------------------------------------- */
  if (typeof document === "undefined") return;

  var MODES = {
    listen: { icon: "👂", zh: "聽", en: "Listen", hint: "聽中文語音，選出相符的圖片。" },
    speak: { icon: "🗣️", zh: "說", en: "Speak", hint: "看圖與母語提示，用中文說出來，交給 Whisper 評分。" },
    read: { icon: "📖", zh: "讀", en: "Read", hint: "讀漢字句子（點字看拼音、聽發音），選出相符的圖片。" },
    type: { icon: "⌨️", zh: "打字", en: "Type", hint: "看圖、聽音，打出漢字或拼音（聲調可加可不加）。" }
  };

  var state = {
    mode: "listen",
    deck: DECK.slice(),
    order: [],
    pos: 0,
    card: null,
    options: [],
    answered: false,
    showPinyin: false,
    stats: { listen: [0, 0], speak: [0, 0], read: [0, 0], type: [0, 0] }
  };

  function $(id) { return document.getElementById(id); }
  function S() { return global.SpeechScoring; }
  function app() { return global.VTApp || {}; }

  function srcLang() {
    var el = $("source-lang");
    var v = el ? el.value : "en";
    return v === "vi" ? "vi" : "en";
  }

  function gloss(card) {
    var lang = srcLang();
    return (lang === "vi" ? card.vi || card.en : card.en || card.vi) || "";
  }

  function pinyinOf(zh) {
    var syl = S() ? S().syllables(zh) : [];
    return syl.map(function (s) { return s.display; }).join(" ");
  }

  function say(text, rate) {
    if (app().speak) return app().speak(text, rate);
    if ("speechSynthesis" in global) {
      var u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-TW";
      if (rate) u.rate = rate;
      global.speechSynthesis.cancel();
      global.speechSynthesis.speak(u);
    }
  }

  function nextCard(autoSay) {
    if (!state.order.length || state.pos >= state.order.length) {
      state.order = shuffle(state.deck);
      state.pos = 0;
    }
    state.card = state.order[state.pos++];
    state.answered = false;
    state.showPinyin = false;
    state.picked = null;
    state.typeResult = null;
    state.typeInput = "";
    state.options = pickOptions(state.deck, state.card, 4);
    render();
    if (autoSay !== false && (state.mode === "listen" || state.mode === "type")) {
      setTimeout(function () { say(state.card.zh); }, 250);
    }
  }

  function record(ok, extra) {
    var s = state.stats[state.mode];
    s[1]++;
    if (ok) s[0]++;
    renderStats();
    // 說 is logged by the speech scorer (with its real score), not here.
    if (state.mode !== "speak" && global.ProgressLog && global.ProgressLog.add) {
      global.ProgressLog.add(Object.assign({
        kind: "practice", mode: state.mode, zh: state.card.zh, ok: !!ok
      }, extra || {}));
    }
  }

  function renderStats() {
    var el = $("pr-stats");
    if (!el) return;
    el.innerHTML = Object.keys(MODES).map(function (k) {
      var s = state.stats[k];
      return '<span class="pr-stat' + (k === state.mode ? " on" : "") + '">' + MODES[k].icon + " " +
        MODES[k].zh + " <b>" + s[0] + "/" + s[1] + "</b></span>";
    }).join("");
  }

  function pinyinRuby(zh, clickable) {
    var syl = S() ? S().syllables(zh) : [];
    var k = 0;
    return Array.from(zh).map(function (ch) {
      if (!HAN_RE.test(ch)) return '<span class="pr-punct">' + esc(ch) + "</span>";
      var py = syl[k++];
      return '<ruby class="pr-ch' + (clickable ? " tap" : "") + '" data-char="' + esc(ch) + '">' + esc(ch) +
        "<rt>" + esc(py ? py.display : "") + "</rt></ruby>";
    }).join("");
  }

  function answerReveal(card, ok, extra) {
    return '<div class="pr-reveal ' + (ok ? "ok" : "no") + '">' +
      '<div class="pr-verdict">' + (ok ? "✅ 答對了！" : "❌ 再試試看") + (extra || "") + "</div>" +
      '<div class="pr-zh">' + pinyinRuby(card.zh, true) + "</div>" +
      '<div class="pr-gloss">' + esc(gloss(card)) + "</div>" +
      "</div>";
  }

  function choiceGrid(withGloss) {
    return '<div class="pr-choices">' + state.options.map(function (c) {
      var cls = "pr-choice";
      if (state.answered) {
        if (c.id === state.card.id) cls += " right";
        else if (c.id === state.picked) cls += " wrong";
      }
      return '<button type="button" class="' + cls + '" data-pick="' + esc(c.id) + '"' +
        (state.answered ? " disabled" : "") + ">" + illustrationSVG(c, { suffix: "opt", label: "選項" }) +
        (withGloss || state.answered ? '<span class="pr-cap">' + esc(gloss(c)) + "</span>" : "") +
        "</button>";
    }).join("") + "</div>";
  }

  function audioButtons() {
    return '<div class="pr-audio">' +
      '<button type="button" class="pr-btn" data-act="play">🔊 播放</button>' +
      '<button type="button" class="pr-btn" data-act="slow">🐢 慢速</button>' +
      "</div>";
  }

  function renderListen() {
    var c = state.card;
    return '<div class="pr-prompt"><div class="pr-big-ear">👂</div>' + audioButtons() +
      '<p class="pr-q">你聽到的是哪一張圖？</p></div>' +
      choiceGrid(false) +
      (state.answered ? answerReveal(c, state.picked === c.id) : "");
  }

  function renderRead() {
    var c = state.card;
    return '<div class="pr-prompt">' +
      '<div class="pr-read ' + (state.showPinyin ? "show-py" : "") + '">' + pinyinRuby(c.zh, true) + "</div>" +
      '<div class="pr-audio">' +
      '<button type="button" class="pr-btn" data-act="pinyin">' + (state.showPinyin ? "🙈 隱藏拼音" : "🔤 顯示拼音") + "</button>" +
      '<button type="button" class="pr-btn" data-act="play">🔊 朗讀</button>' +
      "</div>" +
      '<p class="pr-q">點任何一個字可以聽發音。這句話是哪一張圖？</p></div>' +
      choiceGrid(false) +
      (state.answered ? answerReveal(c, state.picked === c.id) : "");
  }

  function renderSpeak() {
    var c = state.card;
    return '<div class="pr-scene">' + illustrationSVG(c, { suffix: "main" }) + "</div>" +
      '<p class="pr-gloss big">' + esc(gloss(c)) + "</p>" +
      '<div class="pr-hint ' + (state.answered ? "" : "blur") + '" data-act="reveal" title="點一下顯示提示">' +
      pinyinRuby(c.zh, true) + "</div>" +
      '<div class="pr-audio">' +
      '<button type="button" class="pr-btn" data-act="reveal">💡 ' + (state.answered ? "已顯示提示" : "顯示提示") + "</button>" +
      '<button type="button" class="pr-btn" data-act="play">🔊 聽示範</button>' +
      '<button type="button" class="pr-btn primary" data-act="record">🎙️ 錄音並評分</button>' +
      "</div>" +
      '<p class="pr-q small">按「錄音並評分」會把這句放進下方評分區並開始錄音；說完再按一次「停止」，然後按「開始評分」。</p>';
  }

  function renderType() {
    var c = state.card;
    var res = state.typeResult;
    var fb = "";
    if (res && res.mode !== "empty") {
      fb = '<div class="pr-units">' + res.units.map(function (u) {
        return '<span class="pr-unit ' + (u.ok ? "ok" : "no") + '"><b>' + esc(u.expected) + "</b><i>" +
          esc(u.got || "—") + "</i></span>";
      }).join("") + "</div>" +
        '<div class="pr-type-score">' + (res.mode === "hanzi" ? "漢字" : "拼音") + "正確率 <b>" + res.score + "%</b>" +
        (res.mode === "pinyin" && res.tonesTyped ? "（聲調 " + res.tonesRight + "/" + res.tonesTyped + "）" : "") +
        (res.extra ? "，多打了一些字" : "") + "</div>";
      if (state.answered) fb += answerReveal(c, res.correct);
    }
    return '<div class="pr-scene small">' + illustrationSVG(c, { suffix: "main" }) + "</div>" +
      '<p class="pr-gloss">' + esc(gloss(c)) + "</p>" +
      audioButtons() +
      '<div class="pr-type-row">' +
      '<input id="pr-type-input" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" ' +
      'placeholder="打漢字（我想喝熱茶）或拼音（wo3 xiang3 / wǒ xiǎng / woxiang）">' +
      '<button type="button" class="pr-btn primary" data-act="check">檢查</button>' +
      "</div>" + fb;
  }

  function render() {
    var body = $("pr-body");
    if (!body || !state.card) return;
    document.querySelectorAll(".pr-tab").forEach(function (t) {
      t.classList.toggle("on", t.dataset.mode === state.mode);
      t.setAttribute("aria-selected", t.dataset.mode === state.mode ? "true" : "false");
    });
    $("pr-mode-hint").textContent = MODES[state.mode].hint;
    var html = "";
    if (state.mode === "listen") html = renderListen();
    else if (state.mode === "read") html = renderRead();
    else if (state.mode === "speak") html = renderSpeak();
    else html = renderType();
    body.innerHTML = '<div class="pr-topic">#' + esc(state.card.topic) + "</div>" + html +
      '<div class="pr-nav"><button type="button" class="pr-btn" data-act="next">下一題 ➜</button></div>';
    var inp = $("pr-type-input");
    if (inp) {
      if (state.typeInput) inp.value = state.typeInput;
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          doCheck();
        }
      });
      if (!state.answered) inp.focus({ preventScroll: true });
    }
    renderStats();
  }

  function doCheck() {
    var inp = $("pr-type-input");
    var val = inp ? inp.value : "";
    state.typeInput = val;
    var res = checkTyping(state.card.zh, val, S() ? { simplify: S().simplify, syllables: S().syllables } : {});
    state.typeResult = res;
    if (res.mode !== "empty") {
      if (!state.answered) record(res.correct, { typeScore: res.score, answer: val.trim() });
      state.answered = res.correct || state.answered;
      if (res.correct) say(state.card.zh);
    }
    render();
  }

  function onClick(e) {
    var tab = e.target.closest(".pr-tab");
    if (tab) {
      state.mode = tab.dataset.mode;
      state.typeResult = null;
      state.typeInput = "";
      nextCard();
      return;
    }
    var ch = e.target.closest(".pr-ch.tap");
    if (ch && ch.dataset.char) {
      say(ch.dataset.char, 0.75);
      return;
    }
    var pick = e.target.closest("[data-pick]");
    if (pick && !state.answered) {
      state.picked = pick.dataset.pick;
      state.answered = true;
      var ok = state.picked === state.card.id;
      var pickedCard = state.options.filter(function (c) { return c.id === state.picked; })[0];
      record(ok, ok ? {} : { answer: pickedCard ? pickedCard.zh : "" });
      render();
      say(state.card.zh);
      return;
    }
    var act = e.target.closest("[data-act]");
    if (!act) return;
    var a = act.dataset.act;
    if (a === "play") say(state.card.zh);
    else if (a === "slow") say(state.card.zh, 0.7);
    else if (a === "pinyin") { state.showPinyin = !state.showPinyin; render(); }
    else if (a === "reveal") { state.answered = true; render(); }
    else if (a === "check") doCheck();
    else if (a === "next") { state.typeResult = null; state.typeInput = ""; nextCard(); }
    else if (a === "record") {
      record(true);
      if (app().practiceSpeaking) app().practiceSpeaking(state.card.zh);
    }
  }

  function addCustom(zh, sourceText, lang) {
    if (!zh) return;
    var card = makeCustomCard(zh, sourceText || "", lang);
    state.deck = state.deck.filter(function (c) { return c.id !== card.id; });
    state.deck.unshift(card);
    state.order = [];
    state.pos = 0;
    state.order = [card].concat(shuffle(state.deck.filter(function (c) { return c.id !== card.id; })));
    nextCard();
    var sec = $("practice-studio");
    if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function initUI() {
    var root = $("practice-studio");
    if (!root) return;
    $("pr-tabs").innerHTML = Object.keys(MODES).map(function (k) {
      var m = MODES[k];
      return '<button type="button" role="tab" class="pr-tab" data-mode="' + k + '">' +
        '<span class="pr-tab-ic">' + m.icon + "</span><b>" + m.zh + "</b><small>" + m.en + "</small></button>";
    }).join("");
    root.addEventListener("click", onClick);
    nextCard(false);
  }

  api.addCustom = addCustom;
  api.initUI = initUI;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUI);
  else initUI();
})(typeof window !== "undefined" ? window : globalThis);
