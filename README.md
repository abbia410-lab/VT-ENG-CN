---
title: "English → Mandarin Translator + TTS"
emoji: 🗣️
colorFrom: red
colorTo: yellow
sdk: gradio
sdk_version: 5.49.1
app_file: app.py
pinned: false
license: mit
---

# English → Mandarin Translator + TTS + Speech Scoring

Translate English into Mandarin, hear it spoken, then upload a recording of
yourself reading the sentence and get feedback on content, tones and fluency.

## Features

- **Translation** — MyMemory with Google fallback (free, no API key)
- **Pinyin** — tone-marked pinyin via `pypinyin`
- **TTS** — Mandarin audio via `gTTS`
- **Speech scoring** — `openai/whisper-small` transcribes the uploaded audio,
  then the transcript is aligned with the target sentence:
  - *content*: syllable-level (pinyin base) accuracy
  - *tones*: tone accuracy on correctly aligned syllables
  - *fluency*: speaking rate and long pauses from word timestamps

The score is practice feedback based on ASR output, not a phoneme-level
(GOP) pronunciation assessment.

## Run locally

```bash
pip install -r requirements.txt
python app.py
```

`ffmpeg` is required for reading uploaded audio formats.
