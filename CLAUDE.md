# Financial Dashboard — Claude Code 工作手冊

## 這是什麼專案

GitHub Pages 靜態網站，個人自用投資工具。  
即時儀表板（行情 + 專家會診 + 後續建議 + 資產配置 + 新聞）→ 個股會診與六層次分析 → 個人資產 → 投資試算。  
目前版本：**v11.3**

Live URL: https://jeremy0819.github.io/Financial-Dashboard/

---

## 檔案架構

```
index.html              殼（HTML + CSP + DB + 全域常數）；VERSION / DB_DATE / TRACKS 在這裡
src/
  theme.js              Tailwind 設定：把 slate/blue/rose… 對應到 CSS 變數（接在 Tailwind 之後載入）
  lib/                  第三方原始檔：tailwind-3.4.17.js（未修改，validate.sh 會核對雜湊）與授權文字
  live.js               即時層：Fugle 盤中報價、輪詢節奏與額度帳本、開收盤判斷、金鑰設定視窗
  experts.js            專家會診（個股六位、大盤六位）、後續建議 stockPlan、資產配置 allocPlan、個股基本資料快取、新聞
  app.css               設計系統：顏色變數（淺色白模 / 深色藍曬圖）+ 所有元件 class
  core.js               資安工具、callClaude、備份還原、cv()/chartTheme()、導覽、全站搜尋、網址 hash
  analysis.js           fmGet（快取+合併）、adjSplit 分割還原、fetchReal、規則引擎 buildChecks/buildView、六層次分析
  portfolio.js          報價快取 pfQuote/pfRefresh、pfCompute（美股換算台幣）、紀律檢核 pfRules、市場指標與溫度計、收支、決策紀錄
  frameworks.js         機構級分析框架引擎（THRESHOLDS, runInstitutional）
  plan.js               我的計畫：四層目標、預備金、0050 穿透、空頭加碼階梯、三燈號、目標金額（設定存 kaku_plan_v1）
  alerts.js / market.js / networth.js / calculator.js / compare.js
  home.js               總覽儀表板：行情列、會診、走勢、建議、配置、持股與觀察名單、新聞（hmPaint 只重畫有變的區塊）
  advisor.js            資產顧問：記一筆買賣 → 立刻重算 → 報告（advPaint 只重畫有變的區塊，表單不重畫）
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

## 導覽與應用模式

頂部導覽 4 組（手機在底部 `#bottomNav`），第二層是 `#subNav`。全部經 `setMode(m)` / `navTo('portfolio/health')`（`src/core.js`）。

```
data-nav   第二層                                   appMode
home       儀表板 / 市場細節                              home, market
stock      個股分析 / 雙股比較                      stock, compare
assets     持股 / 資產顧問 / 健診 / 收支 / 決策紀錄 / 淨資產    portfolio（分頁 pfActiveTab）, networth
calc       —                                        calc
```

- 網址 hash 可直達：`#stock/2330.TW`、`#portfolio/health`；沒有 hash 時進總覽
- 全站搜尋（`/` 鍵）吃代號或中文名稱，名單來自 `TaiwanStockInfo`
- 新增模式要同步改 `NAV_GROUP`、`SUB_NAV`、`MODE_TITLE`、`PANEL_OF` 與 index.html 的面板

### 即時層（src/live.js）

- 盤中報價用 **Fugle 官方行情 API**（免費方案每分鐘 60 次，瀏覽器可直連）。金鑰由使用者自己填，只存 `localStorage` 的 `kaku_fugle_key`，只用標頭送往 `api.fugle.tw`；**不進備份、不進 git、不放網址**
- 不要改抓證交所網站的 MIS 資料：證交所要求對外提供行情須簽約
- `livePoll()` 每輪抓「加權指數 + 這一頁的標的」；`LIVE.sent` 是額度帳本，過去 60 秒最多 58 次。新增呼叫一律走 `fugleGet()`
- 盤中（台北 09:00–13:30 平日）才輪詢；其他時間只抓一次；回傳日期不是今天就標「休市」，不可冒充盤中。分頁在背景時暫停
- 試撮價（`isTrial`）不是成交價，不採用
- 日線後面接盤中價用 `liveSeries()`；原始日線留在 `dayCloses` / `_day`，不可直接改

### 專家會診（src/experts.js）

- 是固定規則，不是 AI：畫面要標「規則推算」；每位專家的話都要帶出實際數字，沒資料就說沒資料
- 個股結論只有一個來源：`buildView()` 的四位分析師（基本面、估值、籌碼、技術）等權平均，少於 3 位有資料不下結論。總覽清單用 `liteReal()`、個股頁用 `fetchReal()`，欄位相同，結論必須一致（E2E 有測）
- 風控與消息面不投票，只提供提醒
- 加碼建議只點名大盤型 ETF 或會診偏多的個股，不可和清單的「先不加碼」矛盾（E2E 有測）
- **缺任何一檔持股的報價（`pfMissing()`），就不算占比、不做紀律檢核、不給買賣數量**（停損訊號與占比無關，保留但不帶股數）
- AI 會診 `aiCouncil()` 只在有 Worker 時出現，只送公開的個股數據與新聞標題，不送持股

### 資產配置（plan.js 的 tarGet + experts.js 的 allocPlan）

- 四層目標：穩健 核心 55／海外 20／衛星 10／防禦 15，另有保守、積極與自訂。**分母是投資金額（股票加可動用現金）；現金與預備金不占比例**，一律經 `cashSplit()` 算，不要自己除
- 上限（單一個股 15%、單一產業 35%、科技股加 0050 60%、衛星單檔 5%）占**總資產**，只寫在 `THRESHOLDS`，各頁不可自己寫死數字
- 防禦倉是股票，不是現金。買進前先扣預備金；沒填預備金就先保留總資產的 15%
- **0050 與 006208 要穿透**：預設 56% 是台積電（使用者可改），算進半導體業；半導體會超過上限時，核心倉就不再補 0050
- 產業上限訂 35% 是因為核心 55% 全放 0050 時，光台積電就占 31%，訂 30% 會永遠過不了（E2E 有測：照目標配置八條紀律可以同時通過）
- 買進順序：防禦倉 → 空頭階梯 → 核心 → 海外 → 衛星。`satHold()` 有理由時（大盤在月線下、過熱、沒資料）衛星倉不補，個股頁也不叫人買
- 衛星倉停損只有一個來源 `brokeState()`：虧損達成本的 10% 全部賣出，不看月線；否則看月線先減一半。健診、配置、逐檔建議都用它
- 大盤型 ETF（0050、00878…與 `US_BROAD` 清單裡的 VOO、VXUS…）不套單一個股上限，也不給停損價；槓桿、反向、債券、單一產業 ETF 照樣限制
- 空頭階梯：加權指數從一年高點跌 20% 以上才啟動，可動用現金平分到還沒用的檔位，觸發了才列入買進。三燈號沒填門檻時用近期行情自動算，不寫死點位
- **預備金、目標金額、每月投入、自訂門檻都是個人數字，只存 `kaku_plan_v1`，不可寫進程式碼、測試或文件**
- 總覽沒有持股時顯示觀察名單與可投入金額試算，**不放示範組合或任何虛構數據**

### 設計規則

- 顏色只用 CSS 變數；canvas / Chart.js 用 `cv('accent')`、`alpha()` 取值，不寫死色碼
- 紅漲綠跌只用 `c-up` / `c-down`（`upCls()`）；好壞狀態用 good / warn / bad（藍 / 褐 / 橘），兩者不可混用
- 圖表的類別序列一律用 `--s1`–`--s5`（核心 s1、衛星 s2、現金 s3、海外 s4、防禦 s5；見 `ALLOC_COLOR`），不用文字色；s4 與 s5 對色覺異常者的差距偏小，旁邊一定要有文字標籤；改色碼要重跑配色檢查（淺色對 `#f6f9f9`、深色對 `#153b67`）
- 主要操作只有一個藍色按鈕（`.btn.pri`）；不用 emoji 當圖示；內文最小 12px，文字對比 ≥ 4.5
- 每頁一個標題、不加人工延遲、不放會過時的靜態「市場觀察」

---

## 台股資料來源

- **FinMind API**：`https://api.finmindtrade.com/api/v4/data`，CORS 開放，免金鑰
- 台股代號格式：`2330.TW`（上市）、`6669.TWO`（上櫃）
- 美股直接用代號：`NVDA`、`TSLA`
- 大盤用 dataset：`TaiwanStockPrice` data_id=`TAIEX`、`TaiwanStockTotalInstitutionalInvestors`、`TaiwanStockTotalMarginPurchaseShortSale`（後兩者不帶 data_id）
- 新聞 `TaiwanStockNews` 一次只回一天；要濾掉「爆料同學會」貼文、只收 http(s) 連結
- FinMind 價格**沒有還原分割**（例：2327、6669），算均線與報酬前一定要過 `adjSplit()`
- 報價快取 `kaku_quote_v1`，30 分鐘內不重抓；個股基本資料與總經快取 `kaku_facts_v1`（4 小時 / 2 小時）
- 總經用 dataset：`InterestRate`（data_id=FED，利率決議）、`TaiwanExchangeRate`（USD）、`GovernmentBondsYield`（United States 10-Year）、`USStockPrice`（^GSPC、^SOX、TSM）
- 限流（402）時總覽每 90 秒補抓缺的項目，最多四次
- 機構健診用 dataset：`TaiwanStockPrice`（200日收盤→MA/RSI）、`TaiwanStockPER`（PE/PB/殖利率）

---

## 機構級分析框架（src/frameworks.js）

依「機構級投資分析框架 v1.0」規格實作的規則引擎，UI 在 💼 資產 → 我的持股 →「🩺 健診」分頁（衛星停損也在同一頁，執行健診時一併算出 MA20）。

| 框架 | 自動化程度 | 資料源 |
|---|---|---|
| F2 多元化 | ✅ 全自動 | pfCompute（產業/因子/防禦層集中度）|
| F3 風控 | ✅ 全自動 | 停損（`brokeState`）+ 部位上限 |
| F4 技術 | ✅ 全自動 | 200日收盤 → MA20/60/120 + RSI14 |
| F6 價值六步驟 | ⚠️ 僅 Step4 | TaiwanStockPER；Step0-3 需財報/AI |
| F7 情緒 | ⚠️ proxy | 持股平均 60 日乖離 + 加密 F&G 參考 |
| F9 成長股息 | ✅ 全自動 | 殖利率分類 + 配比失衡偵測 |
| F1/F5/F8/F10 | ❌ 需 AI/人工 | 無免費結構化資料源，UI 中明確標注 |

- **閾值全部集中在 `THRESHOLDS` 物件**（frameworks.js 頂部），調校只改那裡
- 每個 Signal 掛 `timestamp` + `data_date` + `source_tag`（framework/data/ai）
- 抓資料 3 檔一批，避免 FinMind 免費版 429

---

## 資產顧問（src/advisor.js）

- 網址 `#portfolio/advisor`。上半是更新持股（`advTrade()` 記一筆，或展開共用的 `pfTableHTML()` 直接改），下半是報告
- 三種登記方式 `ADV_SIDE`：**已持有**（設定股數與平均成本，不動現金，沒有持股時預設用它）、買進、賣出。登記與第一次填現金是補資料，不列入「更新前後」比較
- **歸類（核心 / 海外 / 衛星 / 防禦）一定要在表單上看得到**，新股票預設核心倉。新海外標的預設海外倉（`trackFor()`）。歸類決定上限（15% 或 5%）和停損，默默歸類會讓報告叫人賣掉大半持股（v11.1 發生過）
- 記帳規則：買進用加權平均成本；原本沒填成本就維持未知；賣出成本不變，賣光移除；美股用 `pfFx` 換算後增減現金；現金不足的部分視為新投入的資金；不計手續費與稅
- 報告順序：結論 → 更新前後對照 → 最新趨勢對你的影響 → 風險 → 配置 → 空頭階梯與三燈號 → 逐檔建議 → 新聞。全部是規則推算，結論來自 `allocPlan()` 與 `marketVerdict()`，不另外發明分數
- 風險 `advRisk()`：以**目前股數**回推近 60 日，與加權指數逐日比；美股收盤在台股之後，要對齊到前一天；至少 40 個共同報酬才計算；不含匯率變動與股息
- 停損進度 `brokeState()`：虧損達 10% 全部賣出；破月線先減一半 → `h.cut` 記下日期 → 觀察三個交易日 → 沒站回才建議賣其餘。站回月線或買回就清掉。不可移除，否則賣完一半後會一直被叫再賣一半
- `allocPlan()` 與 `stockPlan()` 的賣出股數必須一致（E2E 有測）；超過總資產一成的調整一律分三批
- 產業或本益比沒抓到時要講出來；未知產業不能當成一個產業，也不能算通過
- 損益標籤用 `dayLabel()`：資料不是今天的就標日期，不寫「今日」
- 每天最後一次報告摘要存 `kaku_report_v1`（最多 90 筆，含在備份），供「跟上次報告比」；報價不齊時不存。`v:2` 是四層分類，舊的三層報告不比較各層比例
- 盤中自動重算不可清掉表單輸入（E2E 有測）
- AI 解讀 `advAI()` 只在有 Worker 時出現，送出前 confirm；只送名稱、比重、損益百分比與趨勢，**不送金額、股數、成本**（E2E 有測）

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

傾向（偏多 / 中性 / 偏空）由 `buildView()` 依真實數據規則推算，至少 3 個面向有資料才給；**不得用亂數或預設值補分數**（v9.2 以前的 `fallback()` 就是這樣，已移除）。

精選股觀點有日期（`DB_DATE`）；現價偏離撰寫時超過 25% 時，`dbStale()` 會隱藏合理價與目標價。更新 DB 時要一起改 `DB_DATE`。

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
7. **個人資產資料**僅存在使用者瀏覽器 `localStorage`，不上傳（資產顧問的 AI 解讀需使用者 confirm 才送摘要）。repo 是公開的：姓名、職涯規劃、財務目標與個人金額都不可寫進程式碼、文件或 commit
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
- **CDN**：jsDelivr 腳本必須鎖完整版本 + `integrity` + `crossorigin="anonymous"`（目前 Chart.js 4.6.2）。Tailwind 由自家網站提供（`src/lib/`），不再連 `cdn.tailwindcss.com`；升級方式見 `src/lib/LICENSE-tailwindcss.txt`
- **`'unsafe-inline'`**：因大量 inline `onclick`，script-src 暫時保留；要移除需先把事件改成 `addEventListener`
- `target="_blank"` 必須加 `rel="noopener noreferrer"`；全站 `referrer: no-referrer`
- **收支頁**：定期定額填在 `invest`，是結餘的一部分，不是支出；投資率與儲蓄率分開顯示
- **本機備份**：`exportBackup()` / `importBackup()` 只處理 `backupKeys()` 白名單內的 key，**不含** Worker token 與 Fugle 金鑰；還原前每筆都 parse + `cleanDeep`
- src 腳本帶 `?v=11.3` cache-busting，改版時與 `VERSION` 一起更新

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
