"""English → Mandarin translator with TTS and ASR-based pronunciation scoring."""

from __future__ import annotations

import html
import os
import re
import subprocess
import tempfile
import threading

import gradio as gr
import requests
from pypinyin import Style, lazy_pinyin

from scoring import build_report_html, normalize, score_pronunciation

ASR_MODEL = os.environ.get("ASR_MODEL", "openai/whisper-small")
MAX_AUDIO_SECONDS = 180

_ASR: dict = {"pipe": None, "error": None}
_ASR_LOCK = threading.Lock()

_TTS_DIR = tempfile.mkdtemp(prefix="zh-tts-")

CSS = """
.gradio-container { max-width: 780px !important; margin: 0 auto !important; }
#app-header h1 { color: #7f1d1d; margin-bottom: 2px; }
#app-header p { color: #92400e; margin-top: 0; }
#target-box textarea { font-size: 1.15rem; }
footer { display: none !important; }
"""

# Vercel Speed Insights injection script
SPEED_INSIGHTS_HEAD = """
<script type="module">
  import { injectSpeedInsights } from 'https://cdn.jsdelivr.net/npm/@vercel/speed-insights@2.1.0/dist/index.mjs';
  injectSpeedInsights();
</script>
"""


# --------------------------------------------------------------------------- #
# Speech recognition
# --------------------------------------------------------------------------- #
def get_asr():
    """Load the Whisper pipeline once (CPU)."""
    if _ASR["pipe"] is not None:
        return _ASR["pipe"]
    with _ASR_LOCK:
        if _ASR["pipe"] is None:
            from transformers import pipeline

            _ASR["pipe"] = pipeline(
                "automatic-speech-recognition",
                model=ASR_MODEL,
                device=-1,
                chunk_length_s=30,
            )
            _ASR["error"] = None
    return _ASR["pipe"]


def transcribe(path: str) -> tuple[str, list]:
    asr = get_asr()
    kwargs = {"generate_kwargs": {"language": "zh", "task": "transcribe"}}
    try:
        out = asr(path, return_timestamps="word", **kwargs)
    except Exception:
        # Older transformers / OOM: fall back to segment timestamps.
        out = asr(path, return_timestamps=True, **kwargs)
        out["chunks"] = []
    return (out.get("text") or "").strip(), out.get("chunks") or []


def audio_duration(path: str) -> float | None:
    try:
        res = subprocess.run(
            [
                "ffprobe", "-v", "error", "-show_entries", "format=duration",
                "-of", "csv=p=0", path,
            ],
            capture_output=True,
            text=True,
            timeout=20,
        )
        return float(res.stdout.strip())
    except Exception:
        return None


# --------------------------------------------------------------------------- #
# Translation / pinyin / TTS
# --------------------------------------------------------------------------- #
def _clean_translation(text: str) -> str:
    return html.unescape(text).strip()


def translate_mymemory(text: str) -> str:
    res = requests.get(
        "https://api.mymemory.translated.net/get",
        params={"q": text, "langpair": "en|zh-CN"},
        timeout=12,
        headers={"User-Agent": "Mozilla/5.0"},
    )
    res.raise_for_status()
    data = res.json()
    out = ((data.get("responseData") or {}).get("translatedText") or "").strip()
    bad = ("MYMEMORY WARNING", "QUERY LENGTH LIMIT", "INVALID")
    if out and not any(b in out.upper() for b in bad):
        return _clean_translation(out)
    raise RuntimeError("MyMemory unavailable")


def translate_google(text: str) -> str:
    res = requests.get(
        "https://translate.googleapis.com/translate_a/single",
        params={"client": "gtx", "sl": "en", "tl": "zh-CN", "dt": "t", "q": text},
        timeout=12,
        headers={"User-Agent": "Mozilla/5.0"},
    )
    res.raise_for_status()
    data = res.json()
    out = "".join(seg[0] for seg in (data[0] or []) if seg and seg[0])
    if out.strip():
        return _clean_translation(out)
    raise RuntimeError("Google fallback unavailable")


def translate(text: str) -> tuple[str, str, str | None, str]:
    text = (text or "").strip()
    if not text:
        return "", "", None, "請先輸入英文句子。"

    zh = ""
    try:
        zh = translate_mymemory(text)
    except Exception:
        try:
            zh = translate_google(text)
        except Exception:
            return "", "", None, "翻譯服務暫時無法使用，請稍後再試。"

    pinyin = ""
    try:
        pinyin = " ".join(lazy_pinyin(normalize(zh), style=Style.TONE))
    except Exception:
        pass

    audio = None
    try:
        from gtts import gTTS

        fd, audio = tempfile.mkstemp(dir=_TTS_DIR, suffix=".mp3")
        os.close(fd)
        gTTS(text=zh, lang="zh-CN").save(audio)
    except Exception:
        audio = None

    return zh, pinyin, audio, ""


# --------------------------------------------------------------------------- #
# Scoring
# --------------------------------------------------------------------------- #
def _error_report(title: str, detail: str = "") -> str:
    return (
        '<div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;'
        'border-radius:14px;padding:14px 16px;font-size:.9rem">'
        f"<b>{html.escape(title)}</b>"
        + (f"<div style='margin-top:6px;color:#7f1d1d'>{html.escape(detail)}</div>" if detail else "")
        + "</div>"
    )


def run_scoring(target: str, audio_path: str | None) -> str:
    target = (target or "").strip()
    if not target:
        return _error_report("請先輸入或翻譯出目標句子。")
    if not audio_path:
        return _error_report("請先上傳音檔或使用麥克風錄音。")

    duration = audio_duration(audio_path)
    if duration and duration > MAX_AUDIO_SECONDS:
        return _error_report(
            f"音檔太長（{duration:.0f} 秒）。",
            f"請上傳 {MAX_AUDIO_SECONDS} 秒以內的音檔，或切成短句再評分。",
        )

    try:
        asr_text, chunks = transcribe(audio_path)
    except Exception as exc:
        return _error_report(
            "語音辨識暫時無法使用。",
            f"{type(exc).__name__}: {exc}"[:300],
        )

    if not re.search(r"[\u4e00-\u9fff]", asr_text):
        return _error_report(
            "沒有辨識到中文語音。",
            "請確認音檔包含清楚的華語（普通話）發音，或改用麥克風重新錄音。",
        )

    try:
        result = score_pronunciation(target, asr_text, duration, chunks)
    except Exception as exc:
        return _error_report("評分失敗。", str(exc))

    return build_report_html(result)


# --------------------------------------------------------------------------- #
# UI
# --------------------------------------------------------------------------- #
with gr.Blocks(
    css=CSS,
    theme=gr.themes.Soft(primary_hue="red", secondary_hue="amber", neutral_hue="stone"),
    title="English → Mandarin Translator + Speech Scoring",
    head=SPEED_INSIGHTS_HEAD,
) as demo:
    gr.Markdown(
        "# 🗣️ English → Mandarin\n"
        "翻譯、聽發音，再上傳音檔（或錄音）取得語音評分。\n\n"
        "**Translate → listen → upload or record → score.**",
        elem_id="app-header",
    )

    with gr.Group():
        gr.Markdown("### 1️⃣ 翻譯 Translate")
        with gr.Row():
            english = gr.Textbox(
                label="English",
                placeholder="e.g. Where is the train station?",
                lines=2,
                scale=4,
            )
            translate_btn = gr.Button("翻譯 / Translate 🔊", variant="primary", scale=1)

        with gr.Row():
            hanzi = gr.Textbox(
                label="漢字（可修改作為評分目標）",
                lines=2,
                elem_id="target-box",
                scale=3,
            )
            pinyin = gr.Textbox(label="拼音 Pinyin", lines=2, interactive=False, scale=2)

        tts_audio = gr.Audio(label="發音 Pronunciation", type="filepath", autoplay=True)
        status = gr.Markdown("")

        gr.Examples(
            examples=[
                "Hello, how are you?",
                "Thank you very much!",
                "Where is the bathroom?",
                "I would like a cup of coffee.",
                "See you tomorrow!",
            ],
            inputs=english,
            label="試試例句 Examples",
        )

    with gr.Group():
        gr.Markdown(
            "### 2️⃣ 語音評分 Pronunciation Scoring\n"
            "上傳你朗讀上方「漢字」句子的音檔，或直接用麥克風錄音。"
        )
        audio_in = gr.Audio(
            label="音檔上傳 / 麥克風錄音",
            sources=["upload", "microphone"],
            type="filepath",
        )
        score_btn = gr.Button("開始評分 Score my speech", variant="primary")
        report = gr.HTML()

        gr.Markdown(
            "<sub>評分方式：Whisper 語音辨識 → 與目標句做拼音音節比對（內容、聲調），"
            "再依語速與停頓計算流暢度。屬練習回饋，非音素級（GOP）鑑定。</sub>"
        )

    translate_btn.click(
        translate,
        inputs=english,
        outputs=[hanzi, pinyin, tts_audio, status],
    )
    english.submit(
        translate,
        inputs=english,
        outputs=[hanzi, pinyin, tts_audio, status],
    )
    score_btn.click(run_scoring, inputs=[hanzi, audio_in], outputs=report)

# Preload the model during Space startup so the first request is fast.
try:
    get_asr()
except Exception as exc:  # keep the app alive; retry on first request
    _ASR["error"] = exc

if __name__ == "__main__":
    demo.queue(default_concurrency_limit=1).launch()
