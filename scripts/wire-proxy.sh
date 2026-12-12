#!/bin/bash
# wire-proxy.sh — 把 Cloudflare Worker URL 寫進 index.html
# 用法：bash scripts/wire-proxy.sh https://financial-dashboard-proxy.你的帳號.workers.dev
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HTML="$ROOT/index.html"
URL="$(printf '%s' "${1%/}" | tr 'A-Z' 'a-z')"

if [[ -z "$URL" ]]; then
  echo "用法：bash scripts/wire-proxy.sh <Worker URL>"
  echo "範例：bash scripts/wire-proxy.sh https://financial-dashboard-proxy.jeremy0819.workers.dev"
  echo ""
  echo "目前設定："
  grep "const PROXY_URL=" "$HTML"
  exit 1
fi

# 驗證 URL：只接受 https://主機名（不含路徑/埠號/引號等特殊字元，也避免 sed 注入）
if [[ ! "$URL" =~ ^https://[a-z0-9-]+(\.[a-z0-9-]+)+$ ]]; then
  echo "❌ URL 格式錯誤：只接受 https://主機名（例如 https://xxx.workers.dev），不可含路徑或特殊字元" >&2
  exit 1
fi

if ! grep -q "const PROXY_URL=null;" "$HTML"; then
  echo "❌ index.html 的 PROXY_URL 已不是 null（已設定過？）：" >&2
  grep "const PROXY_URL=" "$HTML" >&2
  exit 1
fi

echo "▶ 寫入 PROXY_URL：$URL"
sed -i "s|const PROXY_URL=null;|const PROXY_URL='$URL';|" "$HTML"

# CSP：connect-src 加入 Worker、移除 api.anthropic.com（代理模式下前端不再直連）
echo "▶ 更新 CSP connect-src"
sed -i "s|connect-src https://api.finmindtrade.com|connect-src $URL https://api.finmindtrade.com|" "$HTML"
sed -i "s| https://api.anthropic.com;|;|; s| https://api.anthropic.com | |" "$HTML"

# 驗證有沒有成功替換
if grep -q "const PROXY_URL='$URL';" "$HTML" && grep -q "connect-src $URL " "$HTML"; then
  echo "✅ 已更新 index.html（PROXY_URL + CSP）"
else
  echo "❌ 替換失敗，請檢查 index.html 的 PROXY_URL 與 CSP connect-src" >&2
  exit 1
fi

echo ""
echo "▶ 驗證 JS 語法..."
bash "$ROOT/scripts/validate.sh"

echo ""
echo "▶ Commit & Push..."
cd "$ROOT"
git add index.html
git commit -m "feat: 接上 Cloudflare Worker 代理（移除前端 API Key 需求）

Worker URL：$URL
使用者不再需要填入 API Key 即可使用 AI 分析。

https://claude.ai/code/session_01BpWioK7twiqWSqh4EdaB5J"
git push origin "$(git branch --show-current)"

echo ""
echo "✅ 完成！GitHub Pages 約 1–2 分鐘後生效"
echo "   訪客無需填 Key，直接使用 AI 六層分析"
