---
name: local-whisper-scorer
description: 接收麥克風錄音或上傳音訊，在瀏覽器本地透過 transformers.js 執行 Whisper（預設 whisper-small）語音辨識，並依 scoring.js 計算內容（音節基底）、聲調與流暢度三項練習評分。當使用者完成錄音或上傳音檔時啟用。
---

# Skill 03：本地 Whisper 語音辨識與三維評分器 (local-whisper-scorer)

## 1. 目標與系統定位
- **對應模組**：`app.js`（瀏覽器端 `transformers.js` Whisper 推論）與 `scoring.js`（拼音對齊與分數計算）
- **核心目標**：在音訊完全不離開使用者裝置的前提下，提供即時、具結構化的跟讀練習回饋（Content、Tones、Fluency）。
- **評估定位聲明**：本模組輸出為**基於自動語音辨識（ASR）轉錄結果之練習回饋**，而非音素層級（GOP, Goodness of Pronunciation）專業發音測評。

## 2. 輸入規格 (Input Contract)
- `audio_blob` (Blob | File)：來自瀏覽器麥克風錄音或使用者本機上傳之音訊檔案
- `normalized_simplified` (string)：Skill 01 產出之簡體正規化目標句
- `target_syllables` (Array)：Skill 02 解析出之目標音節基底 (`base`) 與聲調 (`tone`) 序列
- `model_id` (string, optional)：`transformers.js` Whisper 模型名稱（預設 `"Xenova/whisper-small"`）

## 3. 處理邏輯 (Processing Logic)
1. **本地端音訊前處理與 Whisper ASR 推論**：
   - 將輸入音訊解碼並重採樣為 16kHz 單聲道音訊張量（全流程於瀏覽器記憶體執行，無網路上傳）。
   - 載入快取之 `whisper-small` 模型執行華語轉錄，取得辨識文字與時間戳記（timestamps）資訊，並同樣經 OpenCC 轉為簡體正規化字串以公平比對。
2. **拼音對齊與三維指標計算 (`scoring.js`)**：
   - **內容準確率 (`content_score`, 0–100)**：將 Whisper 辨識結果轉為無聲調拼音基底（pinyin base），與目標音節基底進行序列對齊（如編輯距離／動態規劃對齊），計算音節層級的發音內容準確率。
   - **聲調準確率 (`tone_score`, 0–100)**：僅針對「已正確對齊的音節」比對其聲調編號（1–4 聲與輕聲），計算聲調正確比例，避免因漏字連帶雙重扣分。
   - **流暢度 (`fluency_score`, 0–100)**：依據有效語音時長計算語速（音節／秒）並偵測句中異常長停頓，綜合評估朗讀連貫度。
3. **綜合練習總分計算**：
   - 依權重彙整 `content_score`、`tone_score` 與 `fluency_score`，產出 `overall_score` 與逐字對齊明細供介面高亮顯示。

## 4. 輸出規格 (Output Contract)
```json
{
  "asr_transcript": "我想要一杯热茶",
  "scores": {
    "overall": 88,
    "content": 92,
    "tones": 85,
    "fluency": 86
  },
  "alignment": [
    { "target_char": "我", "target_pinyin": "wǒ", "spoken_pinyin": "wǒ", "syllable_match": true, "tone_match": true },
    { "target_char": "熱", "target_pinyin": "rè", "spoken_pinyin": "rē", "syllable_match": true, "tone_match": false }
  ],
  "disclaimer": "此分數為基於瀏覽器本地 Whisper ASR 輸出的跟讀練習回饋，非音素層級（GOP）發音測評。"
}
```