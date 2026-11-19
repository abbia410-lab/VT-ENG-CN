---
title: "English → Mandarin Translator + TTS"
emoji: 🗣️
colorFrom: red
colorTo: yellow
sdk: static
pinned: false
license: mit
---

# English → Mandarin Translator + TTS + Speech Scoring

Translate English into Mandarin, hear it spoken, then upload a recording (or
record with your microphone) and get feedback on content, tones and fluency.

Everything runs in the browser — no backend, no API keys, and audio never
leaves your device.

## Features

- **Translation** — English or Vietnamese input (auto-detect available),
  via MyMemory with Google fallback
- **Pinyin** — tone-marked pinyin via `pinyin-pro`
- **TTS** — the browser's Mandarin speech voices
- **Speech scoring** — Whisper (`whisper-small` by default) runs locally with
  [transformers.js](https://github.com/huggingface/transformers.js):
  - *content*: syllable-level (pinyin base) accuracy
  - *tones*: tone accuracy on correctly aligned syllables
  - *fluency*: speaking rate and long pauses

Traditional and simplified Chinese are normalised with OpenCC, so a traditional
target sentence is compared fairly against Whisper's simplified output.

The score is practice feedback based on ASR output, not a phoneme-level (GOP)
pronunciation assessment.

## Files

- `index.html` — page layout and styles
- `app.js` — translation, TTS, recording, in-browser Whisper
- `scoring.js` — pinyin alignment and score calculation
- `backend/` — optional Gradio + `transformers` version of the same scorer
  (needs a CPU-backed Space; kept for reference)
