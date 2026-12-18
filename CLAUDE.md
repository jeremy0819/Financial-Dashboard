# Financial Dashboard — Claude Code 工作手冊

## 這是什麼專案

GitHub Pages 靜態網站，個人自用投資工具。  
輸入台股/美股代號 → 抓 FinMind 日收盤 → 六層次分析報告 + 個人資產分析 + 投資計算器。  
目前版本：**v9.2**

Live URL: https://jeremy0819.github.io/Financial-Dashboard/

---

## 檔案架構

```
index.html              殼（HTML + CSS + CSP + DB + 全域常數）
src/
  core.js               核心工具 + 資安工具（esc, cleanDeep, lsGet, pfNorm, callClaude, 備份還原, toast）+ 導覽（setMode, NAV_GROUP/SUB_NAV/MODE_HEAD, 最近查詢, uiSave/Restore）
  analysis.js           fmGet（快取+合併+限流提示）+ 六層次分析 + callAI/sanitizeAI
  portfolio.js          個人資產（renderPortfolio, pfCompute, P&L, 沉沒基金, 決策紀錄）
  frameworks.js         機構級分析框架引擎（THRESHOLDS, fwTechnical/Risk/Diversification/Value/GrowthDividend/Sentiment, runInstitutional）
  alerts.js             價格警報（getAlerts, checkAlerts, renderAlerts）
  market.js             市場快報（fetchMktData, renderMarket）
  networth.js           淨資產追蹤（renderNetworth, nwDrawPie, nwDrawLine）
  calculator.js         投資計算器（renderCalc）
  compare.js            比較分析（renderComparePanel, runCompare, displayCompare）
scripts/
  stock-db.js           精選股票資料庫（6 支：TSMC/MediaTek/Fubon/Delta/NVDA/TSLA）
  validate.sh           語法 + 結構驗證（支援 index.html + src/*.js）
  sync-db.sh            把 stock-db.js 同步回 index.html
  update-stock.sh       一鍵同步 + 驗證 + commit + push
  wire-proxy.sh         把 Cloudflare Worker URL 寫進 PROXY_URL + CSP connect-src
worker/
  index.js              Cloudflare Worker（Anthropic API 代理：Origin + token + 請求白名單 + 限流）
  wrangler.toml         Worker 部署設定
  DEPLOY.md             Worker 部署逐步說明
.claude/
  settings.json         專案層級 Claude Code 設定（hooks + 權限白名單）
  hooks/
    post-edit.sh        PostToolUse hook：Edit/Write index.html 或 src/*.js 後自動驗證 JS
```

> ⚠️ `.claude/settings.json` 引用了 `pre-bash.sh`（PreToolUse for Bash），但該檔案**尚未建立**，hook 會靜默失敗。

---

## 重要架構決策

| 決策 | 原因 |
|---|---|
| 無框架、無 build | GitHub Pages 純靜態，零設定部署 |
| **個人自用**，不守「單一 HTML 可攜帶」承諾 | v9.0 模組化後，index.html + src/ 多檔部署 |
| FinMind API（免金鑰） | 避免申請 key 的摩擦 |
| `const PROXY_URL` 集中管理 API 端點 | `null` = 純 DB 模式；設定後自動切換為 Worker 代理 |
| **src/*.js 全域載入** | 無 import/export，函式互呼不需 module scope |

---

## 三種 AI 部署模式

index.html 設定區的 `const PROXY_URL` 決定 AI 功能如何運作（`MODEL='claude-sonnet-5-5'`）：

| 模式 | `PROXY_URL` 值 | AI 功能 | 使用者操作 |
|---|---|---|---|
| 純 DB 模式（預設） | `null` | 無 AI，精選股顯示策展分析 | 不需任何設定 |
| Cloudflare Worker 代理 | `'https://...'` | 非精選股自動走 AI；持股健診需使用者確認後送出 | 一次性設定；建議設 `ACCESS_TOKEN` 並在側欄填同一組 token |

切換到 Worker 模式：`bash scripts/wire-proxy.sh <Worker URL>`（自動修改 PROXY_URL + CSP connect-src 並 commit）

> 瀏覽器直連模式已停用（HTML 沒有 API Key 輸入欄）；Key 只放 Worker secret。

---

## 導覽與應用模式（前端 UI，v9.2 簡化版）

6 個內部模式收成 **4 個導覽分組**：桌面是左側欄，手機是底部導覽列（`#bottomNav`）＋ ☰ 抽屜（深色模式 / 備份 / 還原 / Worker token）。
同組的兩個模式用頁首的分段按鈕（`#subNav`）切換。全部經 `setMode(m)`（`src/core.js`），未知模式回退 `stock`。

```
分組 data-nav   模式 appMode   畫面
📈 stock        stock          個股分析：頁首下方搜尋列 #stockBar → 六層次分析 Tab；無結果時顯示歡迎頁（最近查詢 / 熱門標的 / 工具捷徑）
                compare        雙股比較：雷達圖 + 指標對比
💼 assets       portfolio      我的持股：4 分頁 → 📊 持股 / 🩺 健診 / 💵 收支 / 📈 決策紀錄
                networth       淨資產：每月快照 + 趨勢圖
🌍 market       market         台股溫度計 + 匯率 / 加密 / 恐懼貪婪（單一來源失敗不影響其他）
🧮 calc         calc           複利 / 定期定額 / 72法則 / 台灣定存
```

- 個人資產分頁內容：**持股**＝持股表 + 配置圓餅 + 紀律檢核 + 配置建議 + 價格警報；**健診**＝機構健診 + 衛星停損 + 風險熱力圖（+ AI 健診，僅 Worker 模式）；**收支**＝月度報表 + 沉沒基金；**決策紀錄**
- 舊分頁名仍可傳給 `pfSwitchTab`（`PF_TAB_ALIAS`：inst/stoploss→health、monthly/sinking→cash、mkttemp→holdings）
- 新增模式時要同步改 `MODE_HEAD`、`NAV_GROUP`、`PANEL_OF`（必要時 `SUB_NAV`），以及側欄 + 底部導覽的按鈕
- 介面原則：每頁只有一個標題（在頁首），不重複放標題列；不加人工延遲；靜態「市場觀察」類文字不放（會過時）；漲跌色一律台灣慣例紅漲綠跌（含加密貨幣）

---

## 台股資料來源

- **FinMind API**：`https://api.finmindtrade.com/api/v4/data`，CORS 開放，免金鑰
- 台股代號格式：`2330.TW`（上市）、`6669.TWO`（上櫃）
- 美股直接用代號：`NVDA`、`TSLA`
- 機構健診用 dataset：`TaiwanStockPrice`（200日收盤→MA/RSI）、`TaiwanStockPER`（PE/PB/殖利率）

---

## 機構級分析框架（src/frameworks.js）

依「機構級投資分析框架 v1.0」規格實作的規則引擎，UI 在 💼 資產 → 我的持股 →「🩺 健診」分頁（衛星停損也在同一頁，執行健診時一併算出 MA20）。

| 框架 | 自動化程度 | 資料源 |
|---|---|---|
| F2 多元化 | ✅ 全自動 | pfCompute（產業/因子/防禦層集中度）|
| F3 風控 | ✅ 全自動 | 月線停損 + 部位上限 + 停損紀律 |
| F4 技術 | ✅ 全自動 | 200日收盤 → MA20/60/120 + RSI14 |
| F6 價值六步驟 | ⚠️ 僅 Step4 | TaiwanStockPER；Step0-3 需財報/AI |
| F7 情緒 | ⚠️ proxy | 持股平均 60 日乖離 + 加密 F&G 參考 |
| F9 成長股息 | ✅ 全自動 | 殖利率分類 + 配比失衡偵測 |
| F1/F5/F8/F10 | ❌ 需 AI/人工 | 無免費結構化資料源，UI 中明確標注 |

- **閾值全部集中在 `THRESHOLDS` 物件**（frameworks.js 頂部），調校只改那裡
- 每個 Signal 掛 `timestamp` + `data_date` + `source_tag`（framework/data/ai）
- 抓資料 3 檔一批，避免 FinMind 免費版 429

---

## 六層次分析 Tab

```
Tab 0  財務健檢   tabHealth()    六維雷達圖 + 技術均線 + 籌碼
Tab 1  估值分析   tabValuation() P/E / P/B / DCF / 股利
Tab 2  成長潛力   tabGrowth()    市場規模 / AI優勢 / 5/10年展望
Tab 3  多空辯論   tabDebate()    bull[] / bear[] / 分析師共識
Tab 4  投資決策   tabDecision()  BUY/HOLD/AVOID + 催化劑/風險
Tab 5  情境分析   tabScenario()  樂觀/基準/悲觀 + 升息情境
```

`renderTabContent` 的 `fns` 陣列（`src/analysis.js`）必須與上述 Tab 順序完全對應。

---

## 精選股票 DB（6 支）

資料在 `scripts/stock-db.js`（同步存在 `index.html` 的 `const DB`）。

**正確更新步驟**（二選一）：

```bash
# 方法 A：只同步不 commit
bash scripts/update-stock.sh

# 方法 B：同步 + 驗證 + commit + push（一鍵完成）
bash scripts/update-stock.sh --push

# 查看特定股票目前資料
bash scripts/update-stock.sh --ticker 2330.TW
```

> **禁止**直接手動修改 `index.html` 裡的 `const DB` 區塊，否則下次 sync 時會被覆蓋。

### DB 欄位結構

```js
{
  co, score(0-100), trend('S'|'W'),
  rev, ni, fcf, margin, debt, hsum,         // 財務健檢
  pe, ipe, dcf, cur, verd, verdz, vsum,     // 估值
  mkt, rate, ai, y5, y10, gsum,             // 成長
  bull[], bear[], bal,                      // 多空
  act, actz, st, lt, cat[], risk[], why,    // 決策
  sc: { best, base, worst }                 // 情境分析 (v6.0)
}
// sc 子物件欄位：label, color, trigger, eps, target, upside, note
```

---

## Claude Code Hooks（.claude/）

| Hook | 觸發時機 | 行為 |
|---|---|---|
| `post-edit.sh` | Edit/Write `index.html` 後 | 自動執行 `node --check` 驗證 JS 語法；失敗則阻止繼續 |
| `pre-bash.sh` | 任何 Bash 工具前 | **檔案不存在**，hook 靜默失敗（不影響功能） |

---

## 常用指令

```bash
# 語法 + 結構驗證（任何修改後必跑）
bash scripts/validate.sh

# 同步 DB（修改 stock-db.js 後）
bash scripts/sync-db.sh

# 一鍵更新股票資料並推送
bash scripts/update-stock.sh --push

# 接上 Cloudflare Worker 代理
bash scripts/wire-proxy.sh https://financial-dashboard-proxy.你的帳號.workers.dev

# 推送到 GitHub Pages（main 分支）
git push origin main
```

---

## 工作流守則

1. **每次修改 `index.html` 後，先跑 `bash scripts/validate.sh`**（hook 也會自動驗 JS，但完整結構檢查只有 validate.sh 才做）
2. **更新個股資料只改 `scripts/stock-db.js`**，然後用 `update-stock.sh` 同步
3. **新增 Tab**：在 `TABS` 陣列加項目 → 實作 `tabXxx(d)` → 在 `renderTabContent` 的 `fns` 陣列同位置加入
4. **台股代號**驗證：純數字 4–6 碼 + `.TW` 後綴，上櫃用 `.TWO`
5. **免責聲明**：每個新功能都要有「僅供參考，非投資建議」（validate.sh 第 6 項會檢查）
6. **AI 呼叫**：一律用 `callClaude(system, user, maxTokens)`（`src/core.js`），它內含 `getApiEndpoint()`/`getApiHeaders()`、超時、refusal/截斷檢查；不要自己 fetch、不要送 `temperature`（API `2026-10-21` 會 400）
7. **個人資產資料**僅存在使用者瀏覽器 `localStorage`，不上傳（AI 健診需使用者 confirm 才送摘要）
8. **資安規則**（validate.sh 第 8 項會檢查）：見下方「資安規範」

---

## 資安規範（v9.1）

四道關卡，新增功能時必須遵守：

| 關卡 | 規則 | 工具 |
|---|---|---|
| 1. 儲存讀取 | localStorage 的 JSON **只能**用 `lsGet(key, 預設值)` 讀（型別檢查 + 清洗 + 損毀回退）；字串用 `lsGetStr` | `src/core.js` |
| 2. 輸出跳脫 | 任何使用者輸入 / localStorage / FinMind / AI 字串插進 `innerHTML` 或屬性前，一律 `esc()` | `src/core.js` |
| 3. 外部資料 | FinMind 每列在 `fmGet` 入口經 `fmClean` 剝除 `<>"'\``；AI JSON 經 `sanitizeAI`（列舉白名單 + 夾限） | `src/analysis.js` |
| 4. 代號白名單 | 股票代號一律 `pfNorm()`：只留 `A-Z0-9.-^`，長度 ≤ 15，純數字自動補 `.TW` | `src/core.js` |

其他：
- **CSP**（index.html `<meta>`）：`object-src 'none'`、`base-uri 'self'`、`form-action 'none'`；script-src 的 jsDelivr 鎖到 Chart.js 單一檔案路徑。新增外部 API 必須同步加進 `connect-src`
- **CDN**：jsDelivr 腳本必須鎖完整版本 + `integrity` + `crossorigin="anonymous"`（目前 Chart.js 4.6.2）。Tailwind Play CDN 無法 SRI，是已知殘餘風險
- **`'unsafe-inline'`**：因大量 inline `onclick`，script-src 暫時保留；要移除需先把事件改成 `addEventListener`
- `target="_blank"` 必須加 `rel="noopener noreferrer"`；全站 `referrer: no-referrer`
- **本機備份**：`exportBackup()` / `importBackup()` 只處理 `backupKeys()` 白名單內的 key，**不含** Worker token；還原前每筆都 parse + `cleanDeep`
- src 腳本帶 `?v=9.2` cache-busting，改版時與 `VERSION` 一起更新

---

## Cloudflare Worker 代理（worker/）

`worker/index.js` 是一個 Anthropic API 反向代理：

- **CORS 白名單**：只允許 `https://jeremy0819.github.io`（`worker/index.js:17`）
- **API Key**：存在 Worker 環境變數 `ANTHROPIC_API_KEY`，前端看不到
- **只允許** `POST /v1/messages`，其他路徑回 404
- 部署指南：`worker/DEPLOY.md`

- **請求白名單**：只放行 `model/max_tokens/system/messages/output_config/fallbacks`，模型限 `claude-sonnet-5-5`，`max_tokens ≤ 8000`
- **選用 `ACCESS_TOKEN`**（`wrangler secret put ACCESS_TOKEN`）：前端從 localStorage `kaku_proxy_token` 帶 `x-proxy-token`
- **限流**：有 `RATE_LIMITER` binding 用它，否則每 isolate 每 IP 10 分鐘 30 次

部署後，用 `wire-proxy.sh` 寫入 URL，`src/core.js` 的 `getApiEndpoint/getApiHeaders/isAIReady` 會自動切換行為。

> 改前端送出的欄位或模型時，要同步改 `worker/index.js` 的 `ALLOWED_FIELDS` / `ALLOWED_MODELS`，否則 Worker 會回 400。

---

## 已知限制

- `pre-bash.sh` 在 `.claude/settings.json` 中被引用但**尚未建立**
- FinMind 免費版有 Rate Limit，多個同時請求可能觸發 429
- 美股資料只有價格和技術面，無財報（FinMind 美股覆蓋有限）
- Cloudflare Worker 免費方案每天 10 萬次請求上限
