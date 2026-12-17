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

- **Multimodal practice studio（聽・說・讀・打）** — every sentence is paired
  with an illustrated scene card plus English/Vietnamese meaning:
  - *聽 Listen*: hear the Mandarin (normal / slow) and pick the matching picture
  - *說 Speak*: see the picture and native-language cue, say it in Mandarin,
    and send it straight to the Whisper recorder + scorer
  - *讀 Read*: read the hanzi (tap a character for its sound, toggle pinyin)
    and pick the matching picture
  - *打 Type*: type what you hear/see as hanzi or pinyin (tone marks, tone
    numbers or no tones); per-syllable right/wrong feedback
  - 14 built-in illustrated sentences; any translation can be added with
    「加入聽說讀打字練習」 (its picture is chosen from keywords)
- **Practice feedback** — structured weak-dimension diagnosis (content / tones /
  fluency), clickable focus characters, and learner-tailored retry tips
- **Optional Gemini API mode (`google/skills` · `gemini-api`)** — enter an
  optional API key in the collapsible panel to enhance translation & multimodal
  audio coaching with `gemini-4-hydrogen` and expressive TTS with
  `gemini-3.8-flash-tts` via `@google/genai` (automatically falls back to the
  free browser-only mode when no key is provided or on network error)

Traditional and simplified Chinese are normalised with OpenCC, so a traditional
target sentence is compared fairly against Whisper's simplified output.

The score is practice feedback based on ASR output, not a phoneme-level (GOP)
pronunciation assessment.

## Files

- `index.html` — page layout, 4-stage pipeline indicator, optional Gemini settings panel, and styles
- `app.js` — 4-stage orchestration: translation, pinyin/TTS, recording, in-browser Whisper, optional Gemini hooks
- `gemini.js` — `@google/genai` client wrapper (`gemini-4-hydrogen` & `gemini-3.8-flash-tts`) + PCM-to-WAV helper
- `practice.js` — 聽說讀打 practice studio: illustrated deck, SVG scene cards, typing checker, quiz UI
- `scoring.js` — pinyin alignment, 3D scoring, Skill 04 & Gemini AI coaching report rendering
- `.agents/skills/vt-eng-cn-coach/SKILL.md` — consolidated 4-stage skill specification
- `tests/practice.test.js` — `node tests/practice.test.js`
- `.agents/skills/` — agent skills for working on this repo:
  - `gemini-api` ([google/skills](https://github.com/google/skills)) — `@google/genai` usage for `gemini.js`
  - `webapp-testing` ([anthropics/skills](https://github.com/anthropics/skills)) — Playwright testing of the UI flow
  - `frontend-design` ([anthropics/skills](https://github.com/anthropics/skills)) — UI design guidance for `index.html`
  - `vt-eng-cn-coach` — specification of the 4-stage pipeline and scoring formulas
  - `course-report` — structure and rules for the course report (theory, technical details, findings)
  - `user-test-study` — user-test protocol, consent form, SUS and custom questionnaire, score log template
- `backend/` — optional Gradio + `transformers` version of the same scorer
  (needs a CPU-backed Space; kept for reference)
