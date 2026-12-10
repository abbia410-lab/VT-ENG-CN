---
name: practice-feedback-guide
description: 依據 Skill 03 產出的內容、聲調與流暢度三維分數及逐字對齊明細，生成具體、低焦慮的跟讀改進提示，引導英語與越南語學習者針對弱項進行重錄練習。當三維評分計算完成並準備呈現回饋畫面時啟用。
---

# Skill 04：跟讀練習建議與回饋引導器 (practice-feedback-guide)

## 1. 目標與系統定位
- **對應模組**：`index.html` 與 `app.js` 結果回饋與重錄引導區塊
- **核心目標**：將數值化的 ASR 比對結果轉化為學習者看得懂、可立即修正的練習方向，避免學習者因單一總分產生挫折感。

## 2. 輸入規格 (Input Contract)
- `scores` (Object)：包含 `overall`、`content`、`tones`、`fluency` 四項分數（0–100）
- `alignment` (Array)：Skill 03 產出的逐字音節與聲調對齊明細
- `detected_lang` (string)：學習者來源語言（`"en"` 或 `"vi"`），用於調整提示語氣與聚焦重點

## 3. 處理邏輯 (Processing Logic)
1. **弱項維度優先診斷**：
   - 若 `content < 75`：優先引導修正字音與音節完整度（列出 `syllable_match: false` 的字詞，建議先點擊 TTS 慢速聽讀該字音）。
   - 若 `content >= 75` 但 `tones < 75`：聚焦聲調輪廓調整（列出 `tone_match: false` 的字詞，標示目標聲調與實際辨識聲調差異）。
   - 若 `fluency < 75`：提醒減少句中過長停頓，建議將長句拆成意群（chunking）後連貫朗讀。
   - 若三項皆達 `85` 分以上：給予正向肯定，並建議可嘗試提升語速至自然對話節奏或挑戰下一句。
2. **重點標記待加強字詞 (`focus_characters`)**：
   - 從 `alignment` 中篩選出 `syllable_match === false` 或 `tone_match === false` 的前 1 至 3 個字詞，供前端介面以顏色標籤高亮提示。
3. **保留 ASR 練習回饋邊界說明**：
   - 當辨識結果出現同音字差異時，提醒學習者系統是透過語音轉文字比對音節與聲調，鼓勵多嘗試幾次以確認穩定度。

## 4. 輸出規格 (Output Contract)
```json
{
  "summary_badge": "音節清晰，聲調可再微調",
  "actionable_tips": [
    "整體字音辨識度很高（92分），建議重點調整「熱 (rè)」的四聲下降語調。",
    "可先點擊上方語音示範聽兩遍「熱茶」的連讀節奏，再重新錄音一次。"
  ],
  "focus_characters": [
    { "char": "熱", "target_pinyin": "rè", "issue": "tone_mismatch" }
  ],
  "ready_for_retry": true
}
```