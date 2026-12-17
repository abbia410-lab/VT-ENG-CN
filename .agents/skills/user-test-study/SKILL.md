---
name: user-test-study
description: Plan, run and analyse a small user test of VT-ENG-CN (tasks, consent, SUS and custom questionnaire, score logging, interview, analysis). Use when preparing the user test, turning raw test records into findings, or writing the findings and feedback section of the report.
---

# VT-ENG-CN 使用者測試

用來規劃、執行、分析小型 user test，產出報告第 3 部分「發現與回饋」需要的資料。範本在 `templates/`。

## 1. 規劃

- **研究問題**（建議 2 到 3 個）：
  1. 學習者覺得系統好不好用？（SUS）
  2. 系統的回饋能不能幫助學習者改善發音？（練習前後的分數）
  3. 系統分數和學習者的自我感受、母語者的判斷是否一致？
- **受測者**：5 到 8 人，盡量包含越南語和英語母語者，以及不同中文程度。課程作業通常不需要倫理審查，但仍要取得同意（`templates/consent.md`）。
- **條件**：記錄每位受測者是否使用 Gemini 模式、Whisper 模型大小、瀏覽器與裝置，因為這些會影響分數。

## 2. 執行流程（每人約 20 分鐘）

依照 `templates/protocol.md`：

1. 說明與同意（2 分鐘）
2. 背景資料與**練習前自評**（聲調、流暢度信心各一題，2 分鐘）
3. 任務 A：輸入指定的 5 句英文或越南文（各句針對一種聲調難點，例如三聲變調、「一」「不」變調、捲舌音），聽示範後錄音，**第一次嘗試**的分數全部記錄。若翻譯和指定中文不同，把指定中文直接貼進目標句欄位，讓所有人比較的是同一句
4. 任務 B：依系統回饋重練同樣 5 句，每句最多 2 次，記錄**最後一次**的分數
5. 任務 C：自由輸入一句自己想說的話
6. SUS、自訂問卷與**練習後自評**（`templates/questionnaire.md`，5 分鐘）
7. 簡短訪談（5 分鐘）

使用放聲思考法（think-aloud）：請受測者邊操作邊說出想法，觀察者記下卡住或困惑的地方。

## 3. 紀錄

- 分數逐句記在 `templates/records.csv`，一列代表一位受測者的一句、一次嘗試。
- 問卷答案記在 `templates/responses.csv`，一列代表一位受測者。
- 受測者一律用代號（P01、P02…），不記錄姓名、聯絡方式或原始錄音檔，除非受測者另外同意保存。
- 觀察與訪談筆記依受測者分開存放，引述要保留原話。

## 4. 分析

先執行腳本取得數字（只用 Python 標準函式庫）：

```bash
python3 .agents/skills/user-test-study/scripts/analyze.py records.csv responses.csv --out summary.md
```

它會輸出第一次和最後一次嘗試的各面向平均、同一人同一句的進步幅度、各句分數、SUS、問卷各題平均，以及練習前後的自評變化。空白欄位會略過，不會補值。

**量化**
- 各面向（content、tones、fluency、overall）第一次與最後一次的平均和標準差
- 練習前後差異（分數，以及 PRE／POST 自評信心）；人數少時只做描述統計，或用 Wilcoxon 符號等級檢定，不要過度宣稱顯著
- SUS 計分：奇數題 = 分數 − 1，偶數題 = 5 − 分數，總和 × 2.5，得到 0 到 100 分；常用參考值約 68 分為平均
- 可以依母語分組比較，但每組人數要寫清楚

**質性**
- 把觀察和訪談筆記切成短句，依主題分類（例如：介面理解、回饋是否有用、聲調、信任分數、技術問題）
- 每個主題寫一句發現，並附 1 到 2 句代表性引述

**對照**
- 把系統標出的錯字和受測者自評，或請一位中文母語者聽錄音的判斷做比較，討論 ASR 評分的可信度

## 5. 寫進報告

依照 `course-report` skill 的第 3 節結構。規則：

- 所有數字都必須來自 `records.csv` 或問卷原始資料，**不可補值或捏造**
- 資料還沒收集時，寫 `【待補】`，不能寫預估值
- 寫出樣本小、受測者可能有偏差等限制
