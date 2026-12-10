---
name: trilingual-translator
description: 接收英語或越南語輸入（支援自動語言偵測），透過 MyMemory（搭配 Google 翻譯備援）轉譯為華語目標句子，並使用 OpenCC 進行繁簡體正規化處理，確保後續語音評分能公平比對。當使用者輸入原文並觸發翻譯流程時啟用。
---

# Skill 01：英／越至華語轉譯與繁簡正規化器 (trilingual-translator)

## 1. 目標與系統定位
- **對應模組**：`app.js` 翻譯與文字前處理模組
- **核心目標**：在純瀏覽器無後端環境下，將學習者的母語或媒介語（英語、越南語）快速轉換為自然華語練習句，並透過繁簡正規化消除字體差異對 ASR 評分的干擾。
- **隱私與運行原則**：純前端執行，不依賴私有後端伺服器或付費 API 金鑰。

## 2. 輸入規格 (Input Contract)
- `source_text` (string)：使用者輸入之英語或越南語原文
- `source_lang` (string)：來源語言代碼（`"auto"`、`"en"` 或 `"vi"`）
- `target_variant` (string, optional)：顯示偏好（預設 `"zh-TW"` 繁體中文）

## 3. 處理邏輯 (Processing Logic)
1. **輸入清理與語言判定**：
   - 去除前後空白字元；若 `source_text` 為空則中止流程並提示輸入內容。
   - 若 `source_lang` 為 `"auto"`，依據字元特徵（如越南語附加符號）或翻譯服務回傳判定來源語系（`en` 或 `vi`）。
2. **雙重備援翻譯機制**：
   - **主服務（MyMemory API）**：發送前端請求取得華語譯文。
   - **備援服務（Google Translate Fallback）**：當 MyMemory 請求超時、額度受限或回傳異常時，自動切換至 Google 翻譯公開端點取得譯文，確保服務可用性。
3. **OpenCC 繁簡正規化**：
   - 使用 OpenCC 同時保留供畫面展示的「標準繁體中文 (`target_traditional`)」以及供後續與 Whisper 簡體輸出比對的「正規化簡體基準 (`normalized_simplified`)」，避免因繁簡字形不同導致音節比對誤判。

## 4. 輸出規格 (Output Contract)
```json
{
  "source_text": "I would like a cup of hot tea.",
  "detected_lang": "en",
  "provider": "mymemory",
  "target_traditional": "我想要一杯熱茶。",
  "normalized_simplified": "我想要一杯热茶。"
}
```