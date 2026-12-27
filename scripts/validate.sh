#!/bin/bash
# validate.sh — 快速語法 + 結構驗證（支援模組化架構）
# 用法：bash scripts/validate.sh
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HTML="$ROOT/index.html"
SRC="$ROOT/src"

echo "🔍 驗證 index.html + src/ 模組 ..."

# 1. 檔案存在
[[ -f "$HTML" ]] || { echo "❌ index.html 不存在"; exit 1; }

# 2. JS 語法 — index.html inline blocks（用 Python 正確萃取，排除 <script src=>）
echo -n "  index.html 內嵌 JS... "
INLINE_JS=$(python3 -c "
import re, sys
with open('$HTML', encoding='utf-8') as f:
    html = f.read()
# 只取沒有 src 屬性的 script 區塊
blocks = re.findall(r'<script(?! src)[^>]*>(.*?)</script>', html, re.DOTALL)
print('\n'.join(blocks))
")
if echo "$INLINE_JS" | node --check 2>/dev/null; then
  echo "✅"
else
  echo "❌  JS 語法錯誤："
  echo "$INLINE_JS" | node --check 2>&1 | head -5
  exit 1
fi

# 3. src/ 模組語法（如果目錄存在）
if [[ -d "$SRC" ]]; then
  echo -n "  src/ 模組語法... "
  FAILED=()
  for f in "$SRC"/*.js; do
    [[ -f "$f" ]] || continue
    node --check "$f" 2>/dev/null || FAILED+=("$(basename "$f")")
  done
  if [[ ${#FAILED[@]} -eq 0 ]]; then
    COUNT=$(ls "$SRC"/*.js 2>/dev/null | wc -l)
    echo "✅ ($COUNT 個模組)"
  else
    echo "❌  語法錯誤：${FAILED[*]}"
    exit 1
  fi
fi

# 4. 關鍵函式存在（搜尋 index.html + src/ 全部）
echo -n "  關鍵函式... "
REQUIRED=(tabHealth tabValuation tabGrowth tabDebate tabDecision tabScenario renderCalc fetchReal renderPortfolio renderHome buildView stockExperts allocPlan livePoll advPaint advRisk planGet cashSplit ladderGet goalMonths)
MISSING=()
for fn in "${REQUIRED[@]}"; do
  # 搜尋 index.html 和所有 src/*.js
  if ! grep -rq "function $fn" "$HTML" "$SRC" 2>/dev/null; then
    MISSING+=("$fn")
  fi
done
if [[ ${#MISSING[@]} -eq 0 ]]; then
  echo "✅"
else
  echo "❌  缺少：${MISSING[*]}"
  exit 1
fi

# 5. DB 包含 6 支精選股票（DB 留在 index.html）
echo -n "  精選股票 DB... "
REQUIRED_TICKERS=("2330.TW" "2454.TW" "2881.TW" "2308.TW" "NVDA" "TSLA")
MISSING_T=()
for t in "${REQUIRED_TICKERS[@]}"; do
  grep -q "'$t'" "$HTML" || MISSING_T+=("$t")
done
if [[ ${#MISSING_T[@]} -eq 0 ]]; then
  echo "✅"
else
  echo "❌  缺少股票：${MISSING_T[*]}"
  exit 1
fi

# 6. 情境分析資料 (sc 欄位)
echo -n "  情境分析資料 (sc)... "
SC_COUNT=$(grep -c "sc:{" "$HTML" 2>/dev/null || true)
if [[ "$SC_COUNT" -ge 6 ]]; then
  echo "✅ ($SC_COUNT 筆)"
else
  echo "⚠️  只找到 $SC_COUNT 筆 sc 情境資料（期望 ≥ 6）"
fi

# 7. 免責聲明
echo -n "  免責聲明... "
grep -rq "不構成.*投資建議\|非投資建議" "$HTML" "$SRC" 2>/dev/null && echo "✅" || echo "⚠️  找不到免責聲明文字"

# 8. 資安檢查（v9.1）
echo -n "  資安檢查... "
SEC=()
# 8a. 不得出現真實 API Key
grep -rqE "sk-ant-[A-Za-z0-9_-]{20,}" "$HTML" "$SRC" "$ROOT/worker" "$ROOT/scripts" 2>/dev/null && SEC+=("發現疑似 Anthropic API Key")
# 8b. CSP 必須存在且含 object-src 'none'
grep -q "Content-Security-Policy" "$HTML" || SEC+=("缺少 CSP")
grep -q "object-src 'none'" "$HTML" || SEC+=("CSP 缺 object-src 'none'")
# 8c. jsDelivr 腳本必須鎖定版本 + integrity
python3 - "$HTML" <<'PY' || SEC+=("jsDelivr 腳本未鎖版本或缺 integrity")
import re, sys
html = open(sys.argv[1], encoding='utf-8').read()
bad = [t for t in re.findall(r'<script[^>]+cdn\.jsdelivr\.net[^>]*>', html)
       if 'integrity=' not in t or not re.search(r'@\d+\.\d+\.\d+/', t)]
sys.exit(1 if bad else 0)
PY
# 8c-2. 外部腳本只允許上面檢查過的 jsDelivr；Tailwind 由自家網站提供，內容必須是未改過的原始檔
python3 - "$HTML" "$SRC" <<'PY' || SEC+=("有未核准的外部腳本，或 src/lib/tailwind-3.4.17.js 與原始檔不符")
import hashlib, re, sys
html = open(sys.argv[1], encoding='utf-8').read()
ext = [u for u in re.findall(r'<script[^>]+src="(https?:)?//([^/"]+)', html) if u[1] != 'cdn.jsdelivr.net']
sha = hashlib.sha256(open(sys.argv[2] + '/lib/tailwind-3.4.17.js', 'rb').read()).hexdigest()
ok = not ext and 'cdn.tailwindcss.com' not in html and 'src/lib/tailwind-3.4.17.js' in html
sys.exit(0 if ok and sha == '176e894661aa9cdc9a5cba6c720044cbbf7b8bd80d1c9a142a7c24b1b6c50d15' else 1)
PY
# 8d. target=_blank 必須有 rel=noopener
python3 - "$HTML" "$SRC" <<'PY' || SEC+=("target=_blank 缺 rel=noopener")
import re, sys, glob
files = [sys.argv[1]] + glob.glob(sys.argv[2] + '/*.js')
bad = [f for f in files for tag in re.findall(r'<a [^>]*target="_blank"[^>]*>', open(f, encoding='utf-8').read()) if 'noopener' not in tag]
sys.exit(1 if bad else 0)
PY
# 8e. 跳脫函式存在；新 API 版本不接受 temperature 等取樣參數
grep -q "function esc(" "$SRC/core.js" || SEC+=("core.js 缺 esc()")
grep -rqE "temperature *:" "$SRC" && SEC+=("src/ 仍送 temperature（API 2026-10-21 會 400）")
# 8f. localStorage JSON 讀取必須走 lsGet()（core.js 內的 lsGet 本身除外）
RAW_READS=$(grep -n "JSON.parse(localStorage" "$SRC"/*.js | grep -v "src/core.js" || true)
[[ -z "$RAW_READS" ]] || SEC+=("有 localStorage 讀取未經 lsGet()")
if [[ ${#SEC[@]} -eq 0 ]]; then
  echo "✅"
else
  echo "❌"
  for s in "${SEC[@]}"; do echo "     - $s"; done
  exit 1
fi

echo ""
echo "✅ 驗證完成"
