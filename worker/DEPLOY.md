# Cloudflare Worker 部署指南

## 這是什麼

把 Anthropic API Key 從使用者瀏覽器移到 Cloudflare Worker，  
讓所有訪客不需要填 API Key 就能使用 AI 分析功能。

## 你需要做的（一次性，約 10 分鐘）

### Step 1：建立 Cloudflare 帳號（免費）
前往 https://dash.cloudflare.com/sign-up 註冊。

### Step 2：安裝 Wrangler CLI
```bash
npm install -g wrangler
wrangler login   # 會開瀏覽器，登入 Cloudflare 帳號
```

### Step 3：部署 Worker
```bash
cd worker/
wrangler deploy
```
部署完成後會顯示你的 Worker URL，格式為：  
`https://financial-dashboard-proxy.你的帳號名.workers.dev`

### Step 4：設定 API Key（存在 Worker 環境，不會洩漏）
```bash
wrangler secret put ANTHROPIC_API_KEY
# 貼上你的 sk-ant-... key，按 Enter
```

### Step 5（建議）：設定存取 token
Origin 檢查只擋得住瀏覽器；有心人用 curl 偽造 Origin 仍可打你的 Worker。設一組只有你知道的 token：
```bash
openssl rand -hex 24          # 產生一組隨機字串
wrangler secret put ACCESS_TOKEN
# 貼上剛剛的字串
```
之後在網站右上角設定選單的「Worker 存取 token」欄位貼上同一組 token（只存在你瀏覽器的 localStorage，不會進 git）。

### Step 6：接上前端（自動改 index.html 的 PROXY_URL + CSP connect-src，並 commit/push）
```bash
bash scripts/wire-proxy.sh https://financial-dashboard-proxy.你的帳號名.workers.dev
```

### Step 7（強烈建議）：在 Anthropic Console 設定每月花費上限
即使 Worker 有白名單與限流，花費上限是最後一道保險。

## Worker 內建的防護（v9.1）

| 防護 | 說明 |
|---|---|
| Origin 白名單 | 只接受 `https://jeremy0819.github.io` |
| 存取 token（選用） | 設了 `ACCESS_TOKEN` 就必須帶 `x-proxy-token`，固定時間比較 |
| 請求白名單 | 只放行 `model / max_tokens / system / messages / output_config / fallbacks`；模型限 `claude-sonnet-5-5`、`max_tokens ≤ 8000`、訊息 ≤ 4 則且每則 ≤ 8000 字、body ≤ 32KB；`stream` / `tools` 等一律拒絕 |
| 限流 | 預設每個 isolate 每 IP 10 分鐘 30 次（軟性）；要全域精準限流可加 `RATE_LIMITER` binding（見 `wrangler.toml` 註解，語法請對照 Cloudflare 官方 Rate Limiting 文件） |
| 錯誤回應 | 一律帶 CORS + `Cache-Control: no-store` + `nosniff`，不回傳內部細節 |

## 費用

Cloudflare Worker 免費方案：每天 10 萬次請求，足夠個人使用。  
Anthropic API 依使用量計費：claude-sonnet-5-5 為 $2 / $10 每百萬 token（輸入/輸出），一次六層分析約 US$0.02–0.05。  
精選 6 檔股票不會呼叫 AI（直接用策展內容），只有其他代號才會。

## 安全性說明

- API Key 永遠不會出現在前端程式碼或 git 歷史
- 瀏覽器端只能從 `https://jeremy0819.github.io` 呼叫；非瀏覽器呼叫請用 `ACCESS_TOKEN` 擋
- 個人持股只有在你按下「AI 健診」並確認後，才會以摘要形式（名稱、比重、損益%）送到 Anthropic
