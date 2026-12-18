/*
 * Learning record (學習紀錄): history log, level & grade score, downloads,
 * and "send to teacher".
 *
 * Every practice answer (聽・讀・打字) and every speech score (說 / 語音評分)
 * is saved in localStorage on this device. From that log we compute:
 *   - 等級分數 (grade score 0–100 → A–E): practice accuracy and the average
 *     speech score, weighted 50/50 (or whichever one exists);
 *   - 經驗等級 (Lv.): experience points from practising.
 * The learner can download the log (CSV for Excel, HTML report that prints
 * to PDF) and send it to a teacher (share sheet with the file on phones,
 * otherwise an e-mail with the summary filled in).
 *
 * Pure logic is exported for Node tests; the DOM part only runs in a browser.
 * Exposed as window.ProgressLog.
 */
(function (global) {
  "use strict";

  var STORE_KEY = "vtProgressLog.v1";
  var PROFILE_KEY = "vtProgressProfile.v1";
  var MAX_ENTRIES = 1000;

  var MODE_NAMES = { listen: "聽", read: "讀", type: "打字", speak: "說" };
  var LEVELS = [
    { min: 0, title: "入門" },
    { min: 50, title: "初級" },
    { min: 150, title: "進階" },
    { min: 300, title: "中級" },
    { min: 500, title: "中高級" },
    { min: 800, title: "高級" },
    { min: 1200, title: "達人" }
  ];

  /* ---------------------------------------------------------------- */
  /* Pure logic                                                         */
  /* ---------------------------------------------------------------- */
  function grade(score) {
    if (score >= 90) return "A";
    if (score >= 80) return "B";
    if (score >= 70) return "C";
    if (score >= 60) return "D";
    return "E";
  }

  function round1(x) { return Math.round(x * 10) / 10; }

  function entryXP(e) {
    if (e.kind === "speech") return 5 + Math.round((Number(e.score) || 0) / 10);
    return e.ok ? 10 : 2;
  }

  function levelFor(xp) {
    var i = 0;
    while (i + 1 < LEVELS.length && xp >= LEVELS[i + 1].min) i++;
    var next = LEVELS[i + 1];
    return {
      level: i + 1,
      title: LEVELS[i].title,
      xp: xp,
      floor: LEVELS[i].min,
      next: next ? next.min : null,
      progress: next ? Math.round(((xp - LEVELS[i].min) / (next.min - LEVELS[i].min)) * 100) : 100
    };
  }

  function summarize(entries) {
    entries = entries || [];
    var modes = { listen: [0, 0], read: [0, 0], type: [0, 0] };
    var speech = [];
    var xp = 0;
    var days = {};
    entries.forEach(function (e) {
      xp += entryXP(e);
      if (e.time) days[String(e.time).slice(0, 10)] = true;
      if (e.kind === "speech") {
        if (e.score != null && !isNaN(e.score)) speech.push(Number(e.score));
      } else if (modes[e.mode]) {
        modes[e.mode][1]++;
        if (e.ok) modes[e.mode][0]++;
      }
    });
    var right = 0;
    var total = 0;
    Object.keys(modes).forEach(function (k) { right += modes[k][0]; total += modes[k][1]; });
    var accuracy = total ? round1((right / total) * 100) : null;
    var speechAvg = speech.length ? round1(speech.reduce(function (a, b) { return a + b; }, 0) / speech.length) : null;
    var speechBest = speech.length ? Math.max.apply(null, speech) : null;
    var score = null;
    if (accuracy != null && speechAvg != null) score = round1(accuracy * 0.5 + speechAvg * 0.5);
    else if (accuracy != null) score = accuracy;
    else if (speechAvg != null) score = speechAvg;
    return {
      count: entries.length,
      modes: modes,
      practiceRight: right,
      practiceTotal: total,
      accuracy: accuracy,
      speechCount: speech.length,
      speechAvg: speechAvg,
      speechBest: speechBest,
      score: score,
      grade: score == null ? "—" : grade(score),
      days: Object.keys(days).length,
      level: levelFor(xp)
    };
  }

  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || "");
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " +
      pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function modeLabel(e) {
    if (e.kind === "speech") return e.independent ? "說（獨立分析）" : "說（語音評分）";
    return MODE_NAMES[e.mode] || e.mode || "";
  }

  function resultLabel(e) {
    if (e.kind === "speech") {
      var s = Math.round(Number(e.score) || 0) + " 分（" + (e.grade || grade(Number(e.score) || 0)) + "）";
      var parts = [];
      if (e.content != null) parts.push("內容 " + Math.round(e.content));
      if (e.tones != null) parts.push("聲調 " + Math.round(e.tones));
      if (e.fluency != null) parts.push("流暢 " + Math.round(e.fluency));
      return parts.length ? s + " · " + parts.join(" / ") : s;
    }
    return (e.ok ? "答對" : "答錯") + (e.typeScore != null ? "（" + e.typeScore + "%）" : "");
  }

  function csvCell(v) {
    var s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(entries, profile) {
    profile = profile || {};
    var head = ["時間", "學生", "練習", "句子", "結果", "答對", "分數", "等級", "內容", "聲調", "流暢", "我的回答"];
    var rows = (entries || []).map(function (e) {
      var isSpeech = e.kind === "speech";
      return [
        fmtTime(e.time),
        profile.name || "",
        modeLabel(e),
        e.zh || "",
        resultLabel(e),
        isSpeech ? "" : (e.ok ? 1 : 0),
        isSpeech ? Math.round(Number(e.score) || 0) : (e.typeScore != null ? e.typeScore : (e.ok ? 100 : 0)),
        isSpeech ? (e.grade || grade(Number(e.score) || 0)) : "",
        e.content == null ? "" : Math.round(e.content),
        e.tones == null ? "" : Math.round(e.tones),
        e.fluency == null ? "" : Math.round(e.fluency),
        e.answer || e.heard || ""
      ].map(csvCell).join(",");
    });
    // BOM so Excel opens the Chinese text as UTF-8.
    return "\ufeff" + [head.join(",")].concat(rows).join("\r\n") + "\r\n";
  }

  function summaryText(entries, profile, opts) {
    profile = profile || {};
    opts = opts || {};
    var s = summarize(entries);
    var lines = [];
    lines.push("【中文學習紀錄】" + (profile.name ? profile.name : ""));
    lines.push("產生時間：" + fmtTime(opts.now || new Date().toISOString()));
    lines.push("");
    lines.push("等級分數：" + (s.score == null ? "尚無資料" : s.score + " 分（" + s.grade + " 級）"));
    lines.push("經驗等級：Lv." + s.level.level + " " + s.level.title + "（" + s.level.xp + " XP）");
    lines.push("練習天數：" + s.days + " 天，共 " + s.count + " 筆紀錄");
    lines.push("聽：" + s.modes.listen[0] + "/" + s.modes.listen[1] +
      "　讀：" + s.modes.read[0] + "/" + s.modes.read[1] +
      "　打字：" + s.modes.type[0] + "/" + s.modes.type[1] +
      (s.accuracy == null ? "" : "（正確率 " + s.accuracy + "%）"));
    lines.push("說（語音評分）：" + s.speechCount + " 次" +
      (s.speechAvg == null ? "" : "，平均 " + s.speechAvg + " 分，最高 " + s.speechBest + " 分"));
    var recent = opts.recent == null ? 15 : opts.recent;
    if (recent && entries && entries.length) {
      lines.push("");
      lines.push("最近 " + Math.min(recent, entries.length) + " 筆：");
      entries.slice(-recent).reverse().forEach(function (e) {
        lines.push("・" + fmtTime(e.time) + "　" + modeLabel(e) + "　" + (e.zh || "") + "　" + resultLabel(e));
      });
    }
    return lines.join("\n");
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function reportHTML(entries, profile, opts) {
    profile = profile || {};
    opts = opts || {};
    var s = summarize(entries);
    var rows = (entries || []).slice().reverse().map(function (e) {
      return "<tr><td>" + esc(fmtTime(e.time)) + "</td><td>" + esc(modeLabel(e)) + "</td><td>" + esc(e.zh) +
        "</td><td>" + esc(resultLabel(e)) + "</td></tr>";
    }).join("");
    function tile(label, value) {
      return '<div class="t"><small>' + esc(label) + "</small><b>" + esc(value) + "</b></div>";
    }
    return "<!DOCTYPE html><html lang=\"zh-Hant\"><head><meta charset=\"UTF-8\">" +
      "<title>中文學習紀錄 " + esc(profile.name || "") + "</title>" +
      "<style>body{font-family:-apple-system,'Segoe UI','Noto Sans TC','Microsoft JhengHei',sans-serif;max-width:820px;margin:24px auto;padding:0 16px;color:#422006}" +
      "h1{color:#7f1d1d;font-size:1.4rem}.meta{color:#92400e;font-size:.9rem}" +
      ".tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}" +
      ".t{background:#fef3c7;border-radius:12px;padding:10px;text-align:center}.t small{display:block;color:#92400e;font-size:.75rem}.t b{font-size:1.2rem;color:#7f1d1d}" +
      "table{width:100%;border-collapse:collapse;font-size:.85rem}th,td{border-bottom:1px solid #fde68a;padding:6px;text-align:left}th{background:#fffbeb}" +
      "@media print{.t{border:1px solid #fde68a}}</style></head><body>" +
      "<h1>🗣️ 中文學習紀錄</h1>" +
      '<p class="meta">學生：' + esc(profile.name || "（未填）") + "　產生時間：" + esc(fmtTime(opts.now || new Date().toISOString())) + "</p>" +
      '<div class="tiles">' +
      tile("等級分數", s.score == null ? "—" : s.score + "（" + s.grade + "）") +
      tile("經驗等級", "Lv." + s.level.level + " " + s.level.title) +
      tile("聽讀打字正確率", s.accuracy == null ? "—" : s.accuracy + "%") +
      tile("語音平均", s.speechAvg == null ? "—" : s.speechAvg + " 分") +
      "</div>" +
      '<p class="meta">聽 ' + s.modes.listen[0] + "/" + s.modes.listen[1] + "　讀 " + s.modes.read[0] + "/" + s.modes.read[1] +
      "　打字 " + s.modes.type[0] + "/" + s.modes.type[1] + "　說 " + s.speechCount + " 次　練習 " + s.days + " 天，共 " + s.count + " 筆</p>" +
      "<table><thead><tr><th>時間</th><th>練習</th><th>句子</th><th>結果</th></tr></thead><tbody>" +
      (rows || '<tr><td colspan="4">尚無紀錄</td></tr>') + "</tbody></table></body></html>";
  }

  function mailtoURL(email, entries, profile) {
    var subject = "中文學習紀錄" + (profile && profile.name ? " - " + profile.name : "");
    var body = summaryText(entries, profile, { recent: 10 }) +
      "\n\n（完整紀錄請見附件 CSV／HTML 報告；如未附上，請學生從「下載」按鈕存檔後附加。）";
    return "mailto:" + encodeURIComponent(email || "").replace(/%40/g, "@") +
      "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
  }

  var api = {
    grade: grade,
    levelFor: levelFor,
    summarize: summarize,
    toCSV: toCSV,
    summaryText: summaryText,
    reportHTML: reportHTML,
    mailtoURL: mailtoURL,
    fmtTime: fmtTime,
    LEVELS: LEVELS
  };

  global.ProgressLog = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  /* ---------------------------------------------------------------- */
  /* Storage                                                            */
  /* ---------------------------------------------------------------- */
  var memLog = [];
  var memProfile = {};

  function load() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORE_KEY);
      return raw ? JSON.parse(raw) : memLog.slice();
    } catch (e) {
      return memLog.slice();
    }
  }

  function save(entries) {
    memLog = entries.slice(-MAX_ENTRIES);
    try {
      if (global.localStorage) global.localStorage.setItem(STORE_KEY, JSON.stringify(memLog));
    } catch (e) { /* private mode / quota: keep in memory */ }
  }

  function loadProfile() {
    try {
      var raw = global.localStorage && global.localStorage.getItem(PROFILE_KEY);
      return raw ? JSON.parse(raw) : Object.assign({}, memProfile);
    } catch (e) {
      return Object.assign({}, memProfile);
    }
  }

  function saveProfile(p) {
    memProfile = Object.assign({}, p);
    try {
      if (global.localStorage) global.localStorage.setItem(PROFILE_KEY, JSON.stringify(memProfile));
    } catch (e) { /* ignore */ }
  }

  function add(entry) {
    var e = Object.assign({ time: new Date().toISOString() }, entry);
    var all = load();
    all.push(e);
    save(all);
    if (typeof document !== "undefined") render(true);
    return e;
  }

  api.add = add;
  api.load = load;

  /* ---------------------------------------------------------------- */
  /* Browser UI                                                         */
  /* ---------------------------------------------------------------- */
  if (typeof document === "undefined") return;

  var showAll = false;

  function $(id) { return document.getElementById(id); }

  function setMsg(text) {
    var el = $("pg-msg");
    if (el) el.textContent = text || "";
  }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes());
  }

  function fileBase() {
    var p = loadProfile();
    var name = String(p.name || "").replace(/[\\/:*?"<>|\s]+/g, "_");
    return "VT-ENG-CN-record" + (name ? "-" + name : "") + "-" + stamp();
  }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  function render(flash) {
    var root = $("progress-log");
    if (!root) return;
    var entries = load();
    var s = summarize(entries);
    var lv = s.level;
    $("pg-tiles").innerHTML =
      '<div class="pg-tile main"><small>等級分數</small><b>' + (s.score == null ? "—" : Math.round(s.score)) +
      '</b><span class="pg-grade g-' + esc(s.grade) + '">' + esc(s.grade === "—" ? "尚無" : s.grade + " 級") + "</span></div>" +
      '<div class="pg-tile"><small>經驗等級</small><b>Lv.' + lv.level + "</b><span>" + esc(lv.title) + "</span>" +
      '<div class="pg-bar"><i style="width:' + lv.progress + '%"></i></div>' +
      '<span class="pg-xp">' + lv.xp + (lv.next ? " / " + lv.next : "") + " XP</span></div>" +
      '<div class="pg-tile"><small>聽讀打字正確率</small><b>' + (s.accuracy == null ? "—" : Math.round(s.accuracy) + "%") +
      "</b><span>" + s.practiceRight + "/" + s.practiceTotal + " 題</span></div>" +
      '<div class="pg-tile"><small>語音平均</small><b>' + (s.speechAvg == null ? "—" : Math.round(s.speechAvg)) +
      "</b><span>" + s.speechCount + " 次" + (s.speechBest == null ? "" : "・最高 " + Math.round(s.speechBest)) + "</span></div>";
    $("pg-modes").innerHTML =
      ["listen", "read", "type"].map(function (k) {
        var m = s.modes[k];
        return '<span class="pr-stat">' + MODE_NAMES[k] + " <b>" + m[0] + "/" + m[1] + "</b></span>";
      }).join("") +
      '<span class="pr-stat">說 <b>' + s.speechCount + " 次</b></span>" +
      '<span class="pr-stat">練習 <b>' + s.days + " 天</b></span>";

    var list = entries.slice().reverse();
    var shown = showAll ? list : list.slice(0, 8);
    $("pg-history").innerHTML = list.length
      ? shown.map(function (e, i) {
        var cls = e.kind === "speech" ? (Number(e.score) >= 80 ? "ok" : "no") : (e.ok ? "ok" : "no");
        return '<li class="pg-item ' + cls + (flash && i === 0 ? " new" : "") + '">' +
          '<span class="pg-when">' + esc(fmtTime(e.time)) + "</span>" +
          '<span class="pg-mode">' + esc(modeLabel(e)) + "</span>" +
          '<span class="pg-zh">' + esc(e.zh || "—") + "</span>" +
          '<span class="pg-res">' + esc(resultLabel(e)) + "</span></li>";
      }).join("")
      : '<li class="pg-empty">還沒有紀錄。做一題聽、讀、打字，或完成一次語音評分就會出現在這裡。</li>';
    var more = $("pg-more");
    more.hidden = list.length <= 8;
    more.textContent = showAll ? "收合" : "顯示全部 " + list.length + " 筆";
  }

  function readProfileInputs() {
    var p = { name: $("pg-name").value.trim(), teacher: $("pg-teacher").value.trim() };
    saveProfile(p);
    return p;
  }

  function sendToTeacher() {
    var p = readProfileInputs();
    var entries = load();
    if (!entries.length) { setMsg("還沒有紀錄可以傳送，先練習幾題吧！"); return; }
    if (!p.name) { setMsg("請先填寫學生姓名，老師才知道是誰的紀錄。"); $("pg-name").focus(); return; }
    var html = reportHTML(entries, p);
    var text = summaryText(entries, p, { recent: 10 });
    var file = null;
    try {
      file = new File([html], fileBase() + ".html", { type: "text/html" });
    } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ title: "中文學習紀錄 - " + p.name, text: text, files: [file] })
        .then(function () { setMsg("已開啟分享，請選擇要傳給老師的 App（LINE、Email…）。"); })
        .catch(function () { /* user cancelled */ });
      return;
    }
    if (!p.teacher) { setMsg("請填寫老師的 Email。"); $("pg-teacher").focus(); return; }
    download(fileBase() + ".csv", toCSV(entries, p), "text/csv;charset=utf-8");
    global.location.href = mailtoURL(p.teacher, entries, p);
    setMsg("已開啟 Email 並填好摘要；完整紀錄 CSV 已下載，請把它加到附件再送出。");
  }

  function copySummary() {
    var p = readProfileInputs();
    var text = summaryText(load(), p, { recent: 15 });
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { setMsg("已複製摘要，可以貼到 LINE、Google Classroom 或 Email 給老師。"); },
        function () { setMsg("無法複製，請改用下載。"); }
      );
    } else {
      setMsg("這個瀏覽器不支援複製，請改用下載。");
    }
  }

  function onClick(e) {
    var b = e.target.closest("[data-pg]");
    if (!b) return;
    var act = b.dataset.pg;
    var p = readProfileInputs();
    var entries = load();
    if (act === "csv") {
      download(fileBase() + ".csv", toCSV(entries, p), "text/csv;charset=utf-8");
      setMsg("已下載 CSV（可用 Excel／Google 試算表開啟）。");
    } else if (act === "html") {
      download(fileBase() + ".html", reportHTML(entries, p), "text/html;charset=utf-8");
      setMsg("已下載報告（用瀏覽器開啟，可列印成 PDF）。");
    } else if (act === "send") sendToTeacher();
    else if (act === "copy") copySummary();
    else if (act === "more") { showAll = !showAll; render(); }
    else if (act === "clear") {
      if (!entries.length) return;
      if (b.dataset.confirm !== "1") {
        b.dataset.confirm = "1";
        b.textContent = "再按一次確認清除";
        setTimeout(function () { b.dataset.confirm = ""; b.textContent = "🗑️ 清除紀錄"; }, 3000);
        return;
      }
      save([]);
      b.dataset.confirm = "";
      b.textContent = "🗑️ 清除紀錄";
      render();
      setMsg("紀錄已清除。");
    }
  }

  function initUI() {
    var root = $("progress-log");
    if (!root) return;
    var p = loadProfile();
    $("pg-name").value = p.name || "";
    $("pg-teacher").value = p.teacher || "";
    $("pg-name").addEventListener("change", readProfileInputs);
    $("pg-teacher").addEventListener("change", readProfileInputs);
    root.addEventListener("click", onClick);
    render();
  }

  api.render = render;
  api.initUI = initUI;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUI);
  else initUI();
})(typeof window !== "undefined" ? window : globalThis);
