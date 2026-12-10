---
name: pinyin-tts-presenter
description: 使用 pinyin-pro 為目標華語句子生成帶聲調符號的漢語拼音，並呼叫瀏覽器內建華語語音合成（TTS）進行標準發音示範，輔助英語與越南語學習者掌握聲調輪廓。當翻譯完成或使用者點擊播放示範語音時啟用。
---

# Skill 02：漢語拼音標註與語音示範器 (pinyin-tts-presenter)

## 1. 目標與系統定位
- **對應模組**：`app.js` 拼音轉換與瀏覽器 Web Speech TTS 播放模組
- **核心目標**：為英語及越南語背景學習者提供「視覺拼音聲調提示」與「聽覺標準語音示範」，降低跟讀前的聲調辨識門檻。

## 2. 輸入規格 (Input Contract)
- `target_traditional` (string)：經 Skill 01 產出之繁體中文目標句子
- `speech_rate` (number, optional)：TTS 語速倍率（預設 `0.9` 至 `1.0`，方便學習者聽清聲調）
- `preferred_voice_lang` (string, optional)：偏好語音語系（優先選擇 `zh-TW`，其次 `zh-CN` 或任意可用 `zh` 華語語音）

## 3. 處理邏輯 (Processing Logic)
1. **帶聲調拼音生成 (`pinyin-pro`)**：
   - 呼叫 `pinyin-pro` 將 `target_traditional` 轉換為帶聲調符號的漢語拼音字串（例如：`wǒ xiǎng yào yī bēi rè chá`），同時保留無聲調拼音基底（pinyin base）與數字聲調陣列供 `scoring.js` 使用。
   - 過濾標點符號，確保音節陣列與漢字逐字對應。
2. **瀏覽器語音（TTS）挑選與播放**：
   - 透過 `window.speechSynthesis.getVoices()` 檢索裝置內建之華語語音引擎（優先匹配台灣華語語音，若無則降級使用一般普通話語音）。
   - 播放前先呼叫 `speechSynthesis.cancel()` 避免重疊發音，並於播放期間同步更新 UI 播放狀態。
   - 若使用者瀏覽器不支援任何華語 TTS 語音包，回傳友善提示而不中斷後續錄音評分功能。

## 4. 輸出規格 (Output Contract)
```json
{
  "target_traditional": "我想要一杯熱茶。",
  "pinyin_tone_marked": "wǒ xiǎng yào yī bēi rè chá",
  "syllables": [
    { "char": "我", "pinyin": "wǒ", "base": "wo", "tone": 3 },
    { "char": "想", "pinyin": "xiǎng", "base": "xiang", "tone": 3 },
    { "char": "要", "pinyin": "yào", "base": "yao", "tone": 4 },
    { "char": "一", "pinyin": "yī", "base": "yi", "tone": 1 },
    { "char": "杯", "pinyin": "bēi", "base": "bei", "tone": 1 },
    { "char": "熱", "pinyin": "rè", "base": "re", "tone": 4 },
    { "char": "茶", "pinyin": "chá", "base": "cha", "tone": 2 }
  ],
  "tts_available": true,
  "selected_voice": "Google 國語（臺灣）"
}
```