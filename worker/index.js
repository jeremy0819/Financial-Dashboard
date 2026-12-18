/**
 * Cloudflare Worker — Anthropic API Proxy（v9.1 資安強化版）
 *
 * 功能：
 *   - API Key 藏在 Worker 環境變數（wrangler secret put ANTHROPIC_API_KEY），前端看不到
 *   - 只允許 GitHub Pages 來源 + 選用存取 token（wrangler secret put ACCESS_TOKEN）
 *   - 請求白名單：只放行本網站實際會送的欄位、模型與上限，擋掉被拿去跑任意請求
 *   - 限流：有 RATE_LIMITER binding 時用它；沒有則用每個 isolate 的軟性限流
 *
 * 前端使用方式：bash scripts/wire-proxy.sh <Worker URL>
 */

const ANTHROPIC_API = 'https://api.anthropic.com';
const API_VERSION = '2026-10-21';
const ALLOWED_ORIGIN = 'https://jeremy0819.github.io'; // 只允許你的 GitHub Pages

// ── 請求白名單 ────────────────────────────────────────────
const ALLOWED_MODELS = ['claude-sonnet-5-5'];
const ALLOWED_FIELDS = new Set(['model', 'max_tokens', 'system', 'messages', 'output_config', 'fallbacks']);
const ALLOWED_EFFORT = ['low', 'medium', 'high'];
const MAX_BODY_BYTES = 32 * 1024;
const MAX_TOKENS = 8000;
const MAX_TEXT_CHARS = 8000;
const MAX_MESSAGES = 4;
const UPSTREAM_TIMEOUT_MS = 100000;

// ── 軟性限流（每個 isolate 各自計數，僅作為沒有 RATE_LIMITER binding 時的保底）──
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 30;
const hits = new Map();

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...corsHeaders(), 'Access-Control-Max-Age': '86400' } });
    }

    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/v1/messages') return fail(404, 'Not found');

    // 1) 來源：瀏覽器無法偽造 Origin；curl 可以，所以建議再設 ACCESS_TOKEN
    if ((request.headers.get('Origin') || '') !== ALLOWED_ORIGIN) return fail(403, 'Forbidden origin');

    // 2) 選用存取 token（固定時間比較，避免時序攻擊）
    if (env.ACCESS_TOKEN && !safeEqual(request.headers.get('x-proxy-token') || '', env.ACCESS_TOKEN)) {
      return fail(401, 'Invalid or missing access token');
    }

    // 3) 限流
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!(await allowRequest(env, ip))) return fail(429, 'Too many requests, please slow down');

    if (!env.ANTHROPIC_API_KEY) return fail(500, 'Server misconfigured');

    // 4) 大小上限 + JSON 解析 + 欄位白名單
    if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY_BYTES) return fail(413, 'Request too large');
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return fail(413, 'Request too large');
    let body;
    try { body = JSON.parse(raw); } catch { return fail(400, 'Invalid JSON'); }
    const err = validate(body);
    if (err) return fail(400, err);

    // 5) 轉發（重新序列化，只送驗證過的內容）
    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': API_VERSION,
    };
    if (body.fallbacks) headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const upstream = await fetch(`${ANTHROPIC_API}/v1/messages`, {
        method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal,
      });
      return new Response(await upstream.text(), {
        status: upstream.status,
        headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
      });
    } catch {
      return fail(502, 'Upstream unavailable or timed out');
    } finally {
      clearTimeout(timer);
    }
  },
};

function validate(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Body must be a JSON object';
  for (const k of Object.keys(b)) if (!ALLOWED_FIELDS.has(k)) return `Field not allowed: ${String(k).slice(0, 40)}`;
  if (!ALLOWED_MODELS.includes(b.model)) return 'Model not allowed';
  if (!Number.isInteger(b.max_tokens) || b.max_tokens < 1 || b.max_tokens > MAX_TOKENS) return `max_tokens must be 1-${MAX_TOKENS}`;
  if (b.system !== undefined && (typeof b.system !== 'string' || b.system.length > MAX_TEXT_CHARS)) return 'Invalid system prompt';
  if (!Array.isArray(b.messages) || b.messages.length < 1 || b.messages.length > MAX_MESSAGES) return `messages must have 1-${MAX_MESSAGES} items`;
  for (const m of b.messages) {
    if (!m || typeof m !== 'object' || Object.keys(m).some(k => k !== 'role' && k !== 'content')) return 'Invalid message shape';
    if (m.role !== 'user' && m.role !== 'assistant') return 'Invalid message role';
    if (typeof m.content !== 'string' || !m.content || m.content.length > MAX_TEXT_CHARS) return 'Message content must be a non-empty string';
  }
  if (b.output_config !== undefined) {
    const oc = b.output_config;
    if (!oc || typeof oc !== 'object' || Object.keys(oc).some(k => k !== 'effort') || !ALLOWED_EFFORT.includes(oc.effort)) {
      return 'Invalid output_config';
    }
  }
  if (b.fallbacks !== undefined && b.fallbacks !== 'default') return 'Invalid fallbacks';
  return null;
}

async function allowRequest(env, ip) {
  if (env.RATE_LIMITER && typeof env.RATE_LIMITER.limit === 'function') {
    try {
      const { success } = await env.RATE_LIMITER.limit({ key: ip });
      return !!success;
    } catch { /* binding 異常時退回軟性限流 */ }
  }
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) { hits.set(ip, recent); return false; }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}

function safeEqual(a, b) {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] || 0) ^ (eb[i] || 0);
  return diff === 0;
}

function fail(status, message) {
  return new Response(JSON.stringify({ type: 'error', error: { type: 'proxy_error', message } }), {
    status,
    headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
  });
}

// 所有回應（含錯誤）都帶 CORS，前端才讀得到錯誤訊息
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-proxy-token',
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  };
}
