---
name: vt-eng-cn-coach
description: Specification of the VT-ENG-CN 4-stage pipeline (translate → pinyin/TTS → ASR → 3D scoring and coaching). Use when changing app.js, scoring.js or gemini.js, when explaining how scores are computed, or when writing the technical section of the course report.
---

# VT-ENG-CN Coach — 四階段流程規格

VT-ENG-CN 是給越南語／英語母語者練習中文口說的純前端網頁。本 skill 是四個階段的正式規格；修改程式時必須維持這裡描述的行為，若行為改變，請同步更新本檔與 README。

## 檔案對照

| 檔案 | 負責 |
|---|---|
| `index.html` | 版面、四階段進度指示（`#pipeline .stage-pill`）、Gemini 設定面板 |
| `app.js` | 流程協調：`pipelineState.stage1..stage4`、`setPipelineStage()` |
| `scoring.js` | 拼音切分、對齊、三面向評分、回饋文字與報告 HTML（`window.SpeechScoring`） |
| `gemini.js` | 選用的 `@google/genai` 包裝（`window.GeminiCoach`） |
| `tests/*.test.js` | 單元測試（目前以 macOS `jsc` 的 `load()` 執行） |
| `backend/` | Gradio 版參考實作，不會部署 |

## Stage 1 — 翻譯

- 輸入：英文或越南文，可自動偵測（`detected_lang` 為 `en` 或 `vi`）。
- 預設：MyMemory API，失敗時改用 Google `translate_a/single`。
- Gemini 模式（`gemini-use-translate` 勾選且有 key）：`translateWithGemini()` 回傳 JSON
  `{detected_lang, target_traditional, normalized_simplified, usage_note}`。
- 輸出以繁體中文顯示；OpenCC 負責繁簡轉換，讓目標句可與 Whisper 的簡體輸出公平比較。

## Stage 2 — 拼音與朗讀

- `pinyin-pro` 產生帶聲調拼音；內部以 `base + tone(0–5)` 表示每個音節（`splitTone()`）。
- 預設用瀏覽器 `speechSynthesis` 的中文語音。
- Gemini 模式：`synthesizeSpeechWithGemini()` 使用 `gemini-3.8-flash-tts`，PCM 轉 WAV 後播放。

## Stage 3 — 錄音與語音辨識

- 錄音或上傳音檔，全部在瀏覽器內處理，音訊不離開裝置（Gemini 指導模式除外）。
- transformers.js（`@huggingface/transformers`，由 CDN 載入）執行 Whisper，可選
  `whisper-small`（預設）、`whisper-base`、`whisper-tiny`。
- 需要 chunk 時間戳，Stage 4 用它計算停頓與語速。

## Stage 4 — 三面向評分與回饋

`scorePronunciation(targetText, asrText, duration, chunks, options)`：

1. 目標句與辨識結果都正規化（簡體、只保留漢字與英數）後切成音節。
2. 以**拼音 base**（不含聲調）做編輯距離對齊（`align()`），每個目標字的狀態為
   `good` / `tone`（音對聲調錯）/ `bad`（替換）/ `missing`（漏字）。
3. 分數（n = 目標音節數）：
   - **content** = 100 × base 相符數 / n
   - **tones** = 100 × base 與聲調都相符的數量 / n
   - **fluency** = 0.72 × rateScore + 0.28 × pauseScore
     - 語速 = 字數 / 實際說話時間（字/秒），2.5–5.5 為 100 分，過慢每少 1 扣 22、過快每多 1 扣 14，最低 35
     - 停頓：相鄰 chunk 間隔 ≥ 0.45 秒算一次長停頓，pauseScore = max(35, 100 − 16 × 次數)
   - **overall** = 0.55 × content + 0.25 × tones + 0.20 × fluency；沒有時間戳時改為 0.68 × content + 0.32 × tones
   - 等第：A ≥ 90、B ≥ 80、C ≥ 70、D ≥ 60，其餘 E
4. `generatePracticeFeedback()` 找出最弱面向，挑最多 3 個重點字（先 missing／bad，再 tone），給繁體中文的重練建議。
5. 沒有目標句時用 `analyzeSpeech()`，只評流暢度。
6. Gemini 模式（`gemini-use-coach`）：`coachPronunciationWithGemini()` 把音訊、目標句、Whisper 結果與本地分數一起送給 `gemini-4-hydrogen`，回傳
   `{summary_badge, tone_diagnosis, actionable_tips[], practice_drill, focus_characters[]}`，在本地報告下方顯示。

## 不可破壞的原則

- **沒有 key 也要能完整運作。** 任何 Gemini 呼叫失敗都必須退回本地結果，不可讓流程中斷。
- **API key 只存在使用者的瀏覽器。** 不可寫進程式碼、commit 或送到 Gemini 以外的地方。
- **誠實標示分數的意義。** 這是根據 ASR 結果的練習回饋，不是音素層級（GOP）的發音評估；Whisper 辨識錯誤會直接影響 content 與 tones。
- 回饋文字一律使用繁體中文。

## 修改後的檢查

1. 跑 `tests/scoring.test.js` 與 `tests/gemini.test.js`，確認輸出 `ALL_TESTS_PASSED` 與 `GEMINI_TESTS_PASSED`。
2. 改到評分公式時，同步更新本檔第 4 段與報告的技術章節。
3. 介面流程可用 `webapp-testing` skill 以 Playwright 走一遍四個階段。
