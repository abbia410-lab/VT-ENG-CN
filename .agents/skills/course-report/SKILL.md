---
name: course-report
description: Write or revise the multimodal AI course report for VT-ENG-CN, organised into the three required sections (theoretical framework and problem, technical details, findings from real use and user-test feedback). Use when drafting, outlining, checking or polishing the report or its slides.
---

# 多模態 AI 課程報告撰寫

課程要求報告包含三個部分。本 skill 說明每部分要寫什麼、素材在 repo 哪裡，以及不能做的事。報告預設使用繁體中文。

## 結構

### 1. 理論框架、解決什麼問題

要回答：誰有什麼困難、為什麼現有方法不夠、本專案用什麼理論說明自己的設計。

- **問題陳述**：越南語／英語母語者學中文時，聲調是最主要的困難；課堂外很難得到即時、具體的發音回饋。越南語本身有聲調，但調類與中文不同，可能產生負遷移；英語母語者則常缺乏聲調意識。
- **可引用的理論方向**（引用前須確認來源真實存在，見下方「規則」）：
  - 第二語言習得中的回饋與注意（例如 noticing、corrective feedback）
  - 電腦輔助發音訓練（CAPT）與自動語音辨識在語言學習中的應用
  - 多媒體／多模態學習理論：文字、拼音、聽覺示範、視覺化回饋同時呈現
  - 降低焦慮的練習設計（低風險、可重複、私下練習）
- **多模態的論點**：本系統結合文字（翻譯與拼音）、語音合成（示範）、語音輸入（Whisper）與視覺化回饋（分數條、重點字），選用時再加上能直接「聽」音訊的多模態模型（Gemini）。
- **與既有工具的比較**：通用翻譯工具只給文字，發音 App 多半需要帳號、付費或上傳音訊；本專案在瀏覽器內完成、不需帳號。

### 2. 技術面

素材全部來自 `vt-eng-cn-coach` skill，請以它為準，不要自行改寫公式。

- 系統架構圖：四個階段 + 選用的 Gemini 分支 + 退回機制
- 每階段使用的模型與函式庫（MyMemory／Google、pinyin-pro、瀏覽器 TTS／`gemini-3.8-flash-tts`、Whisper／transformers.js、`gemini-4-hydrogen`）
- 評分方法：拼音 base 對齊、content／tones／fluency 公式與權重、等第
- 隱私設計：音訊預設不離開裝置，API key 只存在瀏覽器
- 測試：兩份單元測試涵蓋的內容
- **限制**：分數依賴 ASR，不是音素層級評估；Whisper 可能把發音不準的字「猜對」或把正確的字辨識錯；輕聲與變調處理；瀏覽器 TTS 的語音品質因裝置而異

### 3. 發現（實際應用）與 user test 回饋

這一節只能使用真實收集到的資料。測試設計與分析方法請使用 `user-test-study` skill。

- 受測者概況（人數、母語、中文程度），不可出現可辨識個人身分的資訊
- 測試流程與任務
- 量化結果：各面向分數、練習前後差異、SUS 或問卷分數
- 質性回饋：訪談重點，依主題整理並附代表性引述
- 發現：哪些設計有效、哪些讓人困惑，以及系統分數和受測者自我感受是否一致
- 改進方向：每一項都要對應到某個發現

## 規則

- **不可捏造資料。** 沒有測試結果時，第 3 節要寫 `【待補：……】` 佔位，不能編造數字、引述或受測者。
- **不可捏造文獻。** 只引用確實能查到的論文或書籍，並附完整書目；不確定的就標 `【待查證】`。
- **技術描述必須與程式碼一致。** 引用公式或模型名稱前，先對照 `scoring.js`、`gemini.js` 或 `vt-eng-cn-coach`。
- 每個主張都要能回答「證據在哪裡」：程式碼、測試、受測者資料或文獻。

## 交付前檢查

- [ ] 三個部分都在，而且標題清楚
- [ ] 有系統架構圖與介面截圖
- [ ] 評分公式與程式碼一致
- [ ] 有寫出限制
- [ ] user test 的數字都能追溯到原始紀錄
- [ ] 參考文獻格式一致，而且全部都查證過
