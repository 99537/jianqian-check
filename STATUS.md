# 捐前查一下：專案現況說明（2026-11-28）

> 給團隊看的一頁說明：用了什麼技術、做到哪裡、問題在哪、能宣稱到什麼程度。
> 細部任務定義見 `HANDOFF.md`。

## 1. 一句話

民眾拍下募款箱 → AI 把照片上的標示讀成欄位 → **寫死的規則**依《公益勸募條例》與衛福部規範逐項比對 → 給燈號、理由、法條與下一步 → 最後引導到衛福部公益勸募管理系統查證。

## 2. 完成度

| 任務 | 狀態 | 說明 |
|---|---|---|
| T0 專案結構 | ✅ 完成 | 拆成 `src/rules.js`、`src/prompt.js`、`src/app.js`，`node build.mjs` 組回單檔 `dist/index.html` |
| T1 規則單元測試 | ✅ 完成 | HANDOFF 指定的情境全部涵蓋，另加決定性、依據、用語紅線檢查 |
| T2 AI 讀取率評測 | 🟡 工具完成，**尚未實測** | 沒有實拍照片、這台電腦也沒有 API 金鑰 |
| T3 提示詞調整 | ⏳ 等 T2 數據 | `eval/CHANGELOG.md` 已建好 |
| T4 情境測試 | ✅ 完成（20 個情境全過） | 其中 3 個預期燈號是我先擬的，**需要團隊拍板**（見 §5.2） |
| T5 法規核對落地 | ⏳ 等姿穎的清單 | |
| T6 提案數據 | ⏳ 等 T2 實測 | 依規定只寫實測結果，現在沒有數據可寫 |

驗證方式：
- `npm test`：23 項測試全部通過（規則 15、情境 2、評測計分 6）。
- 用 headless Chrome 把新舊兩版放在一起跑示範 A、示範 B，以及手動改文號三種情況。燈號、分數和每條判斷都一致，沒有 console 錯誤。只有日期不同，原因是修好了 v0.1 的一個 bug（見 §5.1）。

## 3. 用了什麼技術

| 層 | 技術 | 為什麼 |
|---|---|---|
| 前端 | 原生 HTML／CSS／JavaScript，單一檔案，不用框架 | 發佈成 Claude artifact 只能單檔；不用框架就不必建置工具鏈 |
| 字型／版面 | Google Fonts（Noto Serif TC＋Noto Sans TC），CSS Grid，`light-dark()` 深色模式 | 「公文檢核單＋審核章」的視覺語言；手機版自動變單欄 |
| AI 讀取（網頁） | claude.ai artifact 的 `window.claude.use('sample')`，多模態送圖 | 不用自架後端、不用放金鑰；**只能在 claude.ai 裡用** |
| 照片前處理 | 瀏覽器 Canvas 把最長邊縮到 1600px、轉 JPEG q=0.85 | 減少傳輸量，照片不落地儲存 |
| 規則引擎 | `src/rules.js` 純函式＋權重常數表 `WEIGHTS` | 同樣輸入一定得到同樣輸出，每條判斷附法條，可稽核 |
| 建置 | `build.mjs`（Node 內建模組）：去掉 import/export 後依序內嵌 | 開發時可以模組化測試，發佈時仍是單檔 |
| 測試 | Node 22 內建 `node:test`，不另裝套件 | 照 HANDOFF 要求 |
| AI 評測 | `eval/run.mjs`＋官方 `@anthropic-ai/sdk`，預設模型 `claude-opus-5-5`；macOS `sips` 縮圖 | 用同一份 PROMPT 與 `cleanExtraction` 跑實拍照片，和人工標註比對 |
| 版控 | git（每個任務一個 commit） | |

### 專案結構

```
src/rules.js        規則引擎（判）：FIELDS、QS、LAW、WEIGHTS、THRESHOLDS、evaluate()
src/prompt.js       抽取提示詞（讀）：PROMPT、PROMPT_VERSION、cleanExtraction()
src/app.js          介面：DOM、照片縮圖、呼叫 AI、示範資料
src/template.html   HTML＋CSS 外殼
build.mjs           → dist/index.html（要發佈的就是這個）
tests/              rules / scenarios / score 測試；scenarios.json 是情境表
eval/               labels.csv（人工正解）、run.mjs、score.mjs、CHANGELOG.md、photos/（不進版控）
index.v0.1.html     原始 MVP，留作對照
```

### 常用指令

```bash
npm test                                   # 全部測試
node build.mjs                             # 產生 dist/index.html
ANTHROPIC_API_KEY=... npm run eval         # 送照片評測，產生 eval/report.md（會產生 API 費用）
npm run eval:score                         # 不呼叫 API，用快取結果重算報告
```

## 4. 可以做到什麼程度

**現在就能展示、提案裡可以寫的：**
- 照片 → 結構化欄位 → 燈號的完整流程（在 claude.ai artifact 裡）；在本機會自動退回手動填寫。
- 規則判斷可重現、可解釋：每條結果都附法條或規範出處，而且有 20 個情境的回歸測試。
- 架構上「AI 讀、規則判、官方證」三段分離，AI 不參與合不合規的判斷，用來回應法律風險的質疑。
- 已經有評測工具：放照片、填標註就能產出各欄位準確率和錯誤類型，包括幻覺填值。

**現在不能宣稱的：**
- ❌ AI 讀取準確率是多少：**還沒有任何實測數據**，提案書不能寫估計值。
- ❌ 能辨別真假：系統只檢查**標示是否齊全、格式是否像樣、日期有沒有過期**。格式正確的假文號一樣會得到低風險，真偽只能靠使用者自己上衛福部系統查。
- ❌ 自動比對官方資料：還沒串接，開放資料比對列在「提案後再做」。

## 5. 現在的問題

### 5.1 已修正
- **示範資料日期少一天**（v0.1 bug）：原本用 `toISOString()` 轉 UTC，在台灣時區 1/1 會變成 12/31。現在改用本地日期，規則引擎內部也統一用 `YYYY-MM-DD` 字串比較。

### 5.2 需要團隊決定（影響燈號）
1. **單純逾期只到「需查證」(y)**：逾期 +3 分，沒到高風險的 5 分。如果團隊認為逾期勸募本身就該亮紅燈，要調高 `WEIGHTS.expired`（情境 S07）。
2. **看不到 ≠ 沒標示**：照片拍糊、AI 讀不到的欄位，現在一律當「缺少標示」計分。只拍到團體名稱就會得 10 分以上，直接亮紅燈（情境 S20）。這對團體不公平，也會讓使用者誤以為有問題。建議在介面上區分「照片沒拍到」和「現場確認沒有標示」。
3. **只缺一項次要標示、名稱看不出是法人**：目前都還是低風險（S03、S12），請確認。

### 5.3 規則本身的限制
- **文號檢查很粗**：只要符合「…字第＋6 位以上數字＋號」就算過，不檢查字軌（例如是不是「衛部救字」或各縣市的字軌）。要等 HANDOFF §6 的字軌清單。
- **法人判斷很粗**：名稱裡有「協會」「基金會」就算通過，「愛心○○協會」即使不是公益性法人也會過。
- **權重全是假設值**：還沒經過實拍資料或法規專家校準。

### 5.4 法規與用語（T5 要一起看）
- 條號、罰則（例如第 24 條「4–20 萬元」）都還沒對照原文，要等姿穎的核對清單。
- **用語紅線的邊界**：判斷訊息裡沒有「詐騙」兩字（有測試把關），但依據欄位「常見詐騙話術特徵」和下一步「若疑似詐騙，撥打 165」有出現。請確認這樣是否可以接受。
- 頁面寫「照片不會儲存」：本工具確實不存照片，但照片會送到 AI 服務處理。建議改成「本工具不儲存照片」，比較精確。

### 5.5 技術面
- **網頁的 AI 只能在 claude.ai artifact 裡跑**，離開 claude.ai 就只剩手動模式。要獨立上線得自架一個小後端代送 API。
- **評測模型和網頁實際用的模型可能不同**：網頁用 artifact 的 `modelTier: 'default'`，評測預設用 `claude-opus-5-5`（可以用 `EVAL_MODEL` 換），所以實測準確率不一定等於使用者實際的體驗。
- 評測縮圖依賴 macOS 的 `sips`，其他系統會直接送原圖；`visual_flags` 目前只記錄，不計入準確率。
- 這台電腦沒有設定 git 使用者名稱，commit 作者是系統自動推斷的。建議執行 `git config --global user.name/user.email`。

## 6. 接下來（對照 HANDOFF 時程）

1. **11/29 下午**：拍 10–20 張照片放進 `eval/photos/`，在 `eval/labels.csv` 填正解（看不到的欄位留空），設好 `ANTHROPIC_API_KEY` 後執行 `npm run eval`。
2. **11/29 晚上**：依 `eval/report.md` 的錯誤類型改 `src/prompt.js`，版本號加一並寫進 CHANGELOG；決定 §5.2 的三件事，改 `WEIGHTS` 和 `scenarios.json`。
3. **姿穎清單到了**：更新 `rules.js` 裡的 `ref`／`LAW` 文字和 HANDOFF 的計分表（T5）。
4. **11/30**：用實測數據產出 `docs/metrics-summary.md`，搭配 Demo 腳本（示範 A → 示範 B → 一張實拍照片）（T6）。
5. 改完重新 `node build.mjs`，把 `dist/index.html` 發佈回 artifact。

> **Artifact 網址（v0.2）**：https://claude.ai/artifact/Fu3rx3kuyafnzG9gi5exKe （已宣告 `sample` 讀圖能力）。
> HANDOFF 上原本那個網址（AtRrRDnSvsHicj5MAPFDSD）這個帳號打不開，可能在隊友的帳號底下，所以另外發佈了一個新的。
