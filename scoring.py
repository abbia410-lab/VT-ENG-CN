"""ASR-based Mandarin pronunciation scoring (no heavy dependencies).

The scorer compares a Whisper transcript against a target sentence at three
levels:

  * content  - syllable-level (pinyin base) alignment accuracy
  * tones    - whether the tones of correctly-aligned syllables match
  * fluency  - speaking rate and long pauses, derived from word timestamps

It is deliberately dependency-light (pypinyin only) so the pure logic can be
unit-tested without torch/transformers.
"""

from __future__ import annotations

import html
import re

from pypinyin import Style, lazy_pinyin

try:  # pypinyin >= 0.37
    from pypinyin.contrib.tone_convert import to_tone
except Exception:  # pragma: no cover - very old pypinyin
    def to_tone(s: str) -> str:  # type: ignore[misc]
        return s


# Keep Hanzi, latin letters and digits; drop punctuation / whitespace.
_KEEP_RE = re.compile(r"[^\u3400-\u4dbf\u4e00-\u9fffA-Za-z0-9]")
_TONE_RE = re.compile(r"^([A-Za-z\u00fc\u00dc]+)([0-5])$")

# Natural Mandarin reading speed (syllables / second) for learners.
RATE_MIN = 2.5
RATE_MAX = 5.5


def normalize(text: str) -> str:
    return _KEEP_RE.sub("", text or "")


def _split_tone(syllable: str) -> tuple[str, str]:
    m = _TONE_RE.match(syllable.strip())
    if m:
        return m.group(1).lower().replace("\u00fc", "v"), m.group(2)
    return syllable.strip().lower(), ""


def syllables(text: str) -> list[dict]:
    """Return one dict per character of ``text`` with base + tone."""
    clean = normalize(text)
    if not clean:
        return []
    raw = lazy_pinyin(
        clean,
        style=Style.TONE3,
        neutral_tone_with_five=True,
        errors=lambda chunk: list(chunk),
    )
    out = []
    for syl in raw:
        base, tone = _split_tone(syl)
        out.append({"raw": syl, "base": base, "tone": tone, "display": to_tone(syl)})
    return out


def _align(target: list[str], heard: list[str]) -> list[tuple[str, int | None, int | None]]:
    """Needleman-Wunsch alignment on base syllables with backtrace."""
    n, m = len(target), len(heard)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        dp[i][0] = i
    for j in range(1, m + 1):
        dp[0][j] = j
    for i in range(1, n + 1):
        ti = target[i - 1]
        row, prev = dp[i], dp[i - 1]
        for j in range(1, m + 1):
            cost = 0 if ti == heard[j - 1] else 1
            row[j] = min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost)

    ops: list[tuple[str, int | None, int | None]] = []
    i, j = n, m
    while i > 0 or j > 0:
        if i > 0 and j > 0:
            cost = 0 if target[i - 1] == heard[j - 1] else 1
            if dp[i][j] == dp[i - 1][j - 1] + cost:
                ops.append(("match" if cost == 0 else "sub", i - 1, j - 1))
                i -= 1
                j -= 1
                continue
        if i > 0 and dp[i][j] == dp[i - 1][j] + 1:
            ops.append(("del", i - 1, None))
            i -= 1
        else:
            ops.append(("ins", None, j - 1))
            j -= 1
    ops.reverse()
    return ops


def _rate_score(rate: float | None) -> float | None:
    if not rate or rate <= 0:
        return None
    if RATE_MIN <= rate <= RATE_MAX:
        return 100.0
    if rate < RATE_MIN:
        return max(35.0, 100.0 - (RATE_MIN - rate) * 22.0)
    return max(35.0, 100.0 - (rate - RATE_MAX) * 14.0)


def _pause_stats(chunks: list[dict]) -> tuple[int, list[tuple[float, float]]]:
    """Long (>0.45s) silences between ASR word chunks."""
    spans = []
    for ch in chunks or []:
        ts = ch.get("timestamp") or (None, None)
        start, end = ts
        if start is not None and end is not None and end > start:
            spans.append((float(start), float(end)))
    spans.sort()
    pauses = []
    for prev, nxt in zip(spans, spans[1:]):
        gap = nxt[0] - prev[1]
        if gap >= 0.45:
            pauses.append((round(prev[1], 2), round(gap, 2)))
    return len(pauses), pauses


def _grade(score: float) -> str:
    if score >= 90:
        return "A"
    if score >= 80:
        return "B"
    if score >= 70:
        return "C"
    if score >= 60:
        return "D"
    return "E"


def score_pronunciation(
    target_text: str,
    asr_text: str,
    duration: float | None = None,
    chunks: list[dict] | None = None,
) -> dict:
    target = syllables(target_text)
    heard = syllables(asr_text)
    n = len(target)

    if n == 0:
        raise ValueError("目標句子是空的")

    ops = _align([s["base"] for s in target], [s["base"] for s in heard])

    chars: list[dict] = []
    missing: list[str] = []
    wrong: list[tuple[str, str]] = []
    tone_errors: list[tuple[str, str, str]] = []
    matches = 0
    tone_matches = 0
    extras: list[str] = []

    for kind, ti, hi in ops:
        if kind == "ins":
            extras.append(heard[hi]["display"] if hi is not None else "")
            continue
        t = target[ti]  # type: ignore[index]
        if kind == "del":
            chars.append({"char": normalize(target_text)[ti], "pinyin": t["display"], "status": "missing"})
            missing.append(t["display"])
            continue

        h = heard[hi]  # type: ignore[index]
        if kind == "match":
            matches += 1
            if t["tone"] == h["tone"]:
                tone_matches += 1
                status = "good"
            else:
                status = "tone"
                tone_errors.append((t["display"], h["display"], h["display"]))
            chars.append({"char": normalize(target_text)[ti], "pinyin": t["display"], "status": status})
        else:
            chars.append({"char": normalize(target_text)[ti], "pinyin": t["display"], "status": "bad"})
            wrong.append((t["display"], h["display"]))

    content = 100.0 * matches / n
    tone = 100.0 * tone_matches / n

    speech_span = None
    spans = []
    for ch in chunks or []:
        ts = ch.get("timestamp") or (None, None)
        if ts[0] is not None and ts[1] is not None and ts[1] > ts[0]:
            spans.append((float(ts[0]), float(ts[1])))
    if spans:
        speech_span = max(e for _, e in spans) - min(s for s, _ in spans)
    elif duration:
        speech_span = duration

    pauses, pause_list = _pause_stats(chunks or [])
    rate = (len(heard) / speech_span) if (heard and speech_span and speech_span > 0.3) else None
    rscore = _rate_score(rate)

    fluency = None
    if rscore is not None:
        pause_score = max(35.0, 100.0 - 16.0 * pauses)
        fluency = 0.72 * rscore + 0.28 * pause_score

    if fluency is None:
        overall = (0.68 * content + 0.32 * tone)
    else:
        overall = 0.55 * content + 0.25 * tone + 0.20 * fluency

    overall = round(max(0.0, min(100.0, overall)), 1)
    content = round(content, 1)
    tone = round(tone, 1)
    fluency = round(fluency, 1) if fluency is not None else None

    return {
        "target": normalize(target_text),
        "asr": asr_text.strip(),
        "chars": chars,
        "missing": missing,
        "wrong": wrong,
        "tone_errors": tone_errors,
        "extras": extras,
        "content": content,
        "tone": tone,
        "fluency": fluency,
        "overall": overall,
        "grade": _grade(overall),
        "rate": round(rate, 2) if rate else None,
        "pauses": pauses,
        "pause_list": pause_list,
        "duration": round(duration, 2) if duration else None,
        "speech_span": round(speech_span, 2) if speech_span else None,
    }


def _score_color(v: float) -> str:
    if v >= 85:
        return "#16a34a"
    if v >= 70:
        return "#d97706"
    if v >= 50:
        return "#ea580c"
    return "#dc2626"


def _bar(label: str, value: float | None, hint: str = "") -> str:
    if value is None:
        return (
            f'<div class="ps-row"><div class="ps-lab">{html.escape(label)}</div>'
            f'<div class="ps-track"><div class="ps-fill" style="width:0%;background:#9ca3af"></div></div>'
            f'<div class="ps-val">--</div></div>'
        )
    color = _score_color(value)
    return (
        f'<div class="ps-row"><div class="ps-lab">{html.escape(label)}</div>'
        f'<div class="ps-track"><div class="ps-fill" style="width:{value:.0f}%;background:{color}"></div></div>'
        f'<div class="ps-val">{value:.0f}</div></div>'
        + (f'<div class="ps-hint">{html.escape(hint)}</div>' if hint else "")
    )


def build_report_html(r: dict) -> str:
    color = _score_color(r["overall"])
    chip_colors = {
        "good": ("#dcfce7", "#166534", "#16a34a"),
        "tone": ("#fef3c7", "#92400e", "#d97706"),
        "bad": ("#fee2e2", "#991b1b", "#dc2626"),
        "missing": ("#f3f4f6", "#6b7280", "#9ca3af"),
    }
    chips = []
    for c in r["chars"]:
        bg, fg, border = chip_colors[c["status"]]
        mark = {"good": "", "tone": "◐", "bad": "✗", "missing": "–"}[c["status"]]
        chips.append(
            f'<span class="ps-chip" style="background:{bg};color:{fg};border-color:{border}">'
            f'{html.escape(c["char"])}<small>{html.escape(c["pinyin"])}</small>'
            f'<i>{mark}</i></span>'
        )

    notes = []
    if r["missing"]:
        notes.append(f"<li><b>漏讀：</b>{html.escape('、'.join(r['missing']))}</li>")
    if r["wrong"]:
        shown = "、".join(f"{html.escape(a)}→{html.escape(b)}" for a, b in r["wrong"][:8])
        notes.append(f"<li><b>讀音不符：</b>{shown}</li>")
    if r["tone_errors"]:
        shown = "、".join(f"{html.escape(a)}（辨識為 {html.escape(b)}）" for a, b, _ in r["tone_errors"][:8])
        notes.append(f"<li><b>聲調：</b>{shown}</li>")
    if r["extras"]:
        notes.append(f"<li><b>多讀：</b>{html.escape('、'.join(r['extras'][:8]))}</li>")
    if not notes:
        notes.append("<li>字詞與聲調都對得很準，繼續保持！</li>")

    rate_txt = f'{r["rate"]:.2f} 字/秒' if r["rate"] else "--"
    if r["rate"]:
        if r["rate"] < RATE_MIN:
            rate_txt += "（偏慢）"
        elif r["rate"] > RATE_MAX:
            rate_txt += "（偏快）"
        else:
            rate_txt += "（適中）"

    duration_txt = f'{r["duration"]:.1f} 秒' if r["duration"] else "--"
    span_txt = f'{r["speech_span"]:.1f} 秒' if r["speech_span"] else "--"

    asr = html.escape(r["asr"] or "（沒有辨識到語音）")
    target = html.escape(r["target"])

    return f"""
<style>
  .ps-card {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans TC", sans-serif;
              color:#1f2937; background:#fffbeb; border:1px solid #fde68a; border-radius:16px; padding:18px 20px; }}
  .ps-top {{ display:flex; align-items:center; gap:18px; flex-wrap:wrap; }}
  .ps-score {{ width:92px; height:92px; border-radius:50%; background:{color}; color:#fff;
               display:flex; flex-direction:column; align-items:center; justify-content:center;
               box-shadow:0 10px 24px rgba(0,0,0,.18); flex:none; }}
  .ps-score b {{ font-size:2rem; line-height:1; }}
  .ps-score span {{ font-size:.75rem; opacity:.9; margin-top:4px; }}
  .ps-title {{ font-size:1.05rem; font-weight:700; color:#7f1d1d; }}
  .ps-sub {{ font-size:.82rem; color:#92400e; margin-top:4px; }}
  .ps-chips {{ display:flex; flex-wrap:wrap; gap:8px; margin:16px 0 6px; }}
  .ps-chip {{ position:relative; display:inline-flex; align-items:center; gap:6px; border:1.5px solid;
              border-radius:12px; padding:7px 10px; font-size:1.25rem; font-weight:600; }}
  .ps-chip small {{ font-size:.72rem; font-weight:500; opacity:.85; }}
  .ps-chip i {{ font-style:normal; font-size:.8rem; opacity:.8; }}
  .ps-row {{ display:flex; align-items:center; gap:10px; margin-top:10px; }}
  .ps-lab {{ width:52px; font-size:.82rem; color:#7f1d1d; font-weight:600; flex:none; }}
  .ps-track {{ flex:1; height:10px; background:#fde68a; border-radius:999px; overflow:hidden; }}
  .ps-fill {{ height:100%; border-radius:999px; transition:width .35s ease; }}
  .ps-val {{ width:34px; text-align:right; font-size:.82rem; font-weight:700; color:#374151; flex:none; }}
  .ps-hint {{ font-size:.72rem; color:#9a3412; margin:2px 0 0 62px; }}
  .ps-notes {{ margin:14px 0 0; padding-left:18px; font-size:.86rem; color:#374151; line-height:1.7; }}
  .ps-meta {{ display:flex; gap:18px; flex-wrap:wrap; margin-top:12px; font-size:.78rem; color:#92400e; }}
  .ps-meta b {{ color:#7f1d1d; }}
  .ps-asr {{ margin-top:12px; background:#fff; border:1px dashed #fbbf24; border-radius:10px; padding:10px 12px;
             font-size:.84rem; color:#374151; }}
  .ps-asr span {{ color:#9a3412; }}
</style>
<div class="ps-card">
  <div class="ps-top">
    <div class="ps-score"><b>{r['overall']:.0f}</b><span>{r['grade']} 級</span></div>
    <div>
      <div class="ps-title">語音評分結果</div>
      <div class="ps-sub">目標：{target}</div>
    </div>
  </div>

  <div class="ps-chips">{''.join(chips)}</div>

  {_bar("內容", r["content"], "綠＝正確 · 黃＝聲調不同 · 紅＝讀音不同 · 灰＝漏讀")}
  {_bar("聲調", r["tone"])}
  {_bar("流暢", r["fluency"], f"語速 {rate_txt}" + (f" · 停頓 {r['pauses']} 次" if r["pauses"] else ""))}

  <ul class="ps-notes">{''.join(notes)}</ul>

  <div class="ps-meta">
    <span>音檔長度 <b>{duration_txt}</b></span>
    <span>有效語音 <b>{span_txt}</b></span>
    <span>語速 <b>{rate_txt}</b></span>
    <span>停頓 <b>{r['pauses']} 次</b></span>
  </div>

  <div class="ps-asr">Whisper 辨識：<span>{asr}</span></div>
</div>
"""
