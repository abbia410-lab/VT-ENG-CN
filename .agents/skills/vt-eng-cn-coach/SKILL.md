---
name: vt-eng-cn-coach
description: >-
  End-to-end 4-stage Mandarin pronunciation coaching workflow for English and
  Vietnamese learners in a pure browser environment, with optional Gemini API
  enhancement from google/skills (`gemini-api` via `@google/genai`):
  (1) EN/VI-to-Mandarin translation with OpenCC Traditional/Simplified
  normalization (MyMemory/Google fallback or `gemini-4-hydrogen`),
  (2) tone-marked pinyin generation and TTS demonstration (Web Speech API or
  `gemini-3.8-flash-tts`), (3) local transformers.js Whisper ASR transcription
  and 3D scoring (content, tones, fluency), and (4) low-anxiety practice
  feedback with focus characters and optional `gemini-4-hydrogen` multimodal
  audio coaching. Use when maintaining, testing, or running the VT-ENG-CN
  translator and speech coach.
---

# VT-ENG-CN Mandarin Pronunciation Coach (`vt-eng-cn-coach`)

Unified 4-stage client-side skill consolidating:
1. `trilingual-translator` (Skill 01)
2. `pinyin-tts-presenter` (Skill 02)
3. `local-whisper-scorer` (Skill 03)
4. `practice-feedback-guide` (Skill 04)
5. Optional `google/skills` `gemini-api` enhancement (`gemini.js` via `@google/genai`)

Zero-key local mode executes 100% in the browser with no private backend or API
keys. When a user supplies an optional Gemini API key (stored only in
`sessionStorage`), Stages 1, 2, and 4 gain Gemini API enhancement with
automatic fallback to local mode on error.

---

## Pipeline Overview

```text
[EN / VI Input]
   │
   ▼  Stage 1: trilingual-translator (app.js + OpenCC)
{ source_text, detected_lang, provider, target_traditional, normalized_simplified }
   │
   ▼  Stage 2: pinyin-tts-presenter (app.js + pinyin-pro + Web Speech TTS)
{ target_traditional, pinyin_tone_marked, syllables, tts_available, selected_voice }
   │
   ▼  Stage 3: local-whisper-scorer (app.js + transformers.js + scoring.js)
{ asr_transcript, scores: { overall, content, tones, fluency }, alignment, disclaimer }
   │
   ▼  Stage 4: practice-feedback-guide (scoring.js + index.html)
{ summary_badge, actionable_tips, focus_characters, ready_for_retry }
```

---

## Stage 1 — Translation & Normalization (`trilingual-translator`)

- **Modules**: `app.js`, `scoring.js` (`OpenCC`)
- **Input**: `source_text` (string), `source_lang` (`"auto" | "en" | "vi"`), `target_variant` (default `"zh-TW"`)
- **Logic**:
  1. Trim `source_text`; abort with a friendly prompt if empty.
  2. If `source_lang === "auto"`, detect Vietnamese diacritics (`VI_CHAR_RE`) -> `"vi"`, otherwise `"en"`.
  3. Translate via **MyMemory API** (`src|zh-CN`); fall back automatically to **Google Translate** public endpoint (`sl=src&tl=zh-CN`) on HTTP error, quota warning, or empty output.
  4. Use OpenCC to produce both:
     - `target_traditional` (`cn -> twp`) for UI display.
     - `normalized_simplified` (`tw -> cn`) for pinyin lookup and fair comparison against Whisper's simplified ASR output.
- **Output**: `{ source_text, detected_lang, provider, target_traditional, normalized_simplified }`

---

## Stage 2 — Pinyin & TTS Demonstration (`pinyin-tts-presenter`)

- **Modules**: `app.js`, `scoring.js` (`pinyin-pro`)
- **Input**: `target_traditional`, `normalized_simplified`, `speech_rate` (default `0.9`), `preferred_voice_lang` (prefer `zh-TW`, then `zh-CN`, then any `zh`)
- **Logic**:
  1. Generate tone-marked pinyin and per-character `{ char, pinyin, base, tone, display }` array from `normalized_simplified` (avoiding traditional-only polyphone misreads such as `車 -> jū`). Strip punctuation before alignment.
  2. Query `window.speechSynthesis.getVoices()` for Mandarin voices, selecting `zh-TW` first, then `zh-CN`, then any `zh` voice.
  3. Call `window.speechSynthesis.cancel()` before speaking to prevent overlap. If no Mandarin TTS voice or Web Speech API is available, show a non-blocking notice without interrupting recording or scoring.
- **Output**: `{ target_traditional, pinyin_tone_marked, syllables, tts_available, selected_voice }`

---

## Stage 3 — Local Whisper ASR & 3D Scoring (`local-whisper-scorer`)

- **Modules**: `app.js` (`transformers.js`, default `Xenova/whisper-small`), `scoring.js`
- **Input**: `audio_blob` (<= 180s), `normalized_simplified` (optional; if omitted, run standalone fluency analysis), `target_syllables`, `model_id`
- **Logic**:
  1. Decode and downmix audio to 16 kHz mono `Float32Array` completely in browser memory.
  2. Run cached Whisper pipeline (`language: "zh"`, `task: "transcribe"`, `return_timestamps: "word"`), normalizing the transcript via OpenCC.
  3. Compute 3D metrics in `scoring.js`:
     - **Content (`0–100`)**: Needleman-Wunsch alignment of tone-stripped pinyin bases (`matches / target_count`).
     - **Tones (`0–100`)**: Tone match ratio across target syllables (`1–4` and neutral `5`).
     - **Fluency (`0–100`)**: Speaking rate (`2.5–5.5` syllables/sec ideal) combined with long-pause penalty (`gap >= 0.45s`).
     - **Overall (`0–100`)**: `0.55 * content + 0.25 * tone + 0.20 * fluency` (or `0.68 * content + 0.32 * tone` when timestamps/duration are unavailable). Scores below `80` require a new recording or audio upload before re-scoring.
  4. Always include the practice disclaimer: scores are ASR-based practice feedback, not phoneme-level Goodness of Pronunciation (GOP) assessment.
- **Output**: `{ asr_transcript, scores: { overall, content, tones, fluency }, alignment, disclaimer }`

---

## Stage 4 — Practice Feedback & Retry Guidance (`practice-feedback-guide`)

- **Modules**: `scoring.js` (`generatePracticeFeedback`), `app.js`, `index.html`
- **Input**: `scores`, `alignment`, `detected_lang` (`"en" | "vi"`)
- **Logic**:
  1. **Weak-dimension priority diagnosis**:
     - `content < 75`: Prioritize syllable/pronunciation clarity; list mismatched/missing characters and suggest listening slowly via Stage 2 TTS.
     - `content >= 75 && tones < 75`: Focus on tone contours; list tone-mismatched characters comparing target tone vs. recognized tone (with EN/VI learner-specific contour hints).
     - `fluency < 75`: Advise reducing long pauses or adjusting pace using phrase chunking.
     - All dimensions `>= 85`: Praise stability and suggest natural conversational speed or a new sentence.
     - Intermediate (`75–84`): Encourage progress and target the lowest dimension.
  2. **Focus characters (`focus_characters`)**: Extract 1–3 highest-priority characters where `syllable_match === false` or `tone_match === false` (`{ char, target_pinyin, spoken_pinyin, issue }`) and render clickable highlight tags with slow TTS replay.
  3. **ASR boundary reminder**: Remind learners when homophones or recognition noise appear that Whisper transcribes words from context and retrying 1–2 times helps verify consistency.
- **Output**: `{ summary_badge, actionable_tips, focus_characters, ready_for_retry }`

---

## Optional Gemini API Enhancement (`google/skills` `gemini-api`)

- **Module**: `gemini.js` (`window.GeminiCoach`)
- **SDK**: Unified `@google/genai` ESM client (Express Mode `enterprise: true` by default, or standard `apiKey` when unchecked).
- **Models** (aligned with `google/skills/skills/cloud/gemini-api`):
  - `gemini-4-hydrogen`: Stage 1 contextual EN/VI → Mandarin JSON translation (`usage_note`) and Stage 4 multimodal audio + transcript pronunciation coaching (`tone_diagnosis`, `actionable_tips`, `practice_drill`, `focus_characters`).
  - `gemini-3.8-flash-tts`: Stage 2 expressive Mandarin TTS (`responseModalities: ["AUDIO"]`, `prebuiltVoiceConfig`), automatically wrapping 24kHz PCM16 output in a RIFF/WAVE header if needed.

---

## Verification

Run the JavaScriptCore unit test suite against `scoring.js` and `gemini.js`:

```sh
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tests/scoring.test.js
/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc tests/gemini.test.js
```
