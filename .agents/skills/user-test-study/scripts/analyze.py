#!/usr/bin/env python3
"""Summarise VT-ENG-CN user-test data. Standard library only.

Usage:
    python3 analyze.py records.csv responses.csv [--out summary.md]

records.csv   one row per participant x sentence x attempt (scores from the app)
responses.csv one row per participant (SUS, custom items, pre/post self-ratings)

Prints a Markdown summary: score means for first vs. last attempt, per-sentence
breakdown, SUS scores, questionnaire item means and self-rating change. Empty
cells are skipped, never filled in.
"""
import csv
import statistics
import sys
from collections import defaultdict

DIMS = ["content", "tones", "fluency", "overall"]


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def fmt(values):
    values = [v for v in values if v is not None]
    if not values:
        return "—"
    if len(values) == 1:
        return f"{values[0]:.1f} (n=1)"
    return f"{statistics.mean(values):.1f} ± {statistics.stdev(values):.1f} (n={len(values)})"


def read(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def scores_section(rows):
    out = ["## 發音分數", ""]
    # first and last attempt per participant x sentence (task A/B only)
    groups = defaultdict(list)
    for r in rows:
        if r.get("task") in ("A", "B") and num(r.get("attempt")) is not None:
            groups[(r["participant"], r["sentence_id"])].append(r)
    if not groups:
        return out + ["`records.csv` 沒有任務 A/B 的資料。", ""]

    first, last = defaultdict(list), defaultdict(list)
    diffs = defaultdict(list)
    for attempts in groups.values():
        attempts.sort(key=lambda r: num(r["attempt"]))
        a, b = attempts[0], attempts[-1]
        for d in DIMS:
            fa, fb = num(a.get(d)), num(b.get(d))
            first[d].append(fa)
            if len(attempts) > 1:
                last[d].append(fb)
                if fa is not None and fb is not None:
                    diffs[d].append(fb - fa)

    out += ["| 面向 | 第一次 | 最後一次 | 差異（同一人同一句） |", "|---|---|---|---|"]
    for d in DIMS:
        out.append(f"| {d} | {fmt(first[d])} | {fmt(last[d])} | {fmt(diffs[d])} |")
    out.append("")

    out += ["### 各句第一次的 overall", "", "| 句子 | overall | tones |", "|---|---|---|"]
    by_sent = defaultdict(list)
    for (p, s), attempts in groups.items():
        attempts.sort(key=lambda r: num(r["attempt"]))
        by_sent[s].append(attempts[0])
    for s in sorted(by_sent):
        rs = by_sent[s]
        out.append(f"| {s} | {fmt([num(r.get('overall')) for r in rs])} | {fmt([num(r.get('tones')) for r in rs])} |")
    out += ["", f"受測者數：{len({p for p, _ in groups})}", ""]
    return out


def sus_score(r):
    vals = [num(r.get(f"sus{i}")) for i in range(1, 11)]
    if any(v is None for v in vals):
        return None
    total = sum((v - 1) if i % 2 == 0 else (5 - v) for i, v in enumerate(vals))
    return total * 2.5


def responses_section(rows):
    out = ["## 問卷", ""]
    if not rows:
        return out + ["`responses.csv` 沒有資料。", ""]
    sus = [sus_score(r) for r in rows]
    out.append(f"- SUS：{fmt(sus)}（填答不完整者不計；68 分常被視為平均水準）")
    for r, s in zip(rows, sus):
        if s is not None:
            out.append(f"  - {r['participant']}: {s:.1f}")
    out += ["", "| 題目 | 平均 |", "|---|---|"]
    for i in range(1, 9):
        out.append(f"| B{i} | {fmt([num(r.get(f'b{i}')) for r in rows])} |")
    out += ["", "| 自評 | 練習前 | 練習後 | 變化 |", "|---|---|---|---|"]
    for i, label in ((1, "聲調信心"), (2, "流暢信心")):
        pre = [num(r.get(f"pre{i}")) for r in rows]
        post = [num(r.get(f"post{i}")) for r in rows]
        ch = [b - a for a, b in zip(pre, post) if a is not None and b is not None]
        out.append(f"| {label} | {fmt(pre)} | {fmt(post)} | {fmt(ch)} |")
    out.append("")
    return out


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    out_path = None
    if "--out" in argv:
        out_path = argv[argv.index("--out") + 1]
        args = [a for a in args if a != out_path]
    if len(args) != 2:
        print(__doc__)
        return 2
    lines = ["# User test 摘要", ""]
    lines += scores_section(read(args[0]))
    lines += responses_section(read(args[1]))
    lines += ["> 樣本數小，以上為描述統計；報告中請避免宣稱統計顯著。", ""]
    text = "\n".join(lines)
    if out_path:
        with open(out_path, "w", encoding="utf-8") as f:
            f.write(text)
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
