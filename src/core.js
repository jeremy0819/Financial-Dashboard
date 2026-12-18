// ─── core.js ─────────────────────────────────────────────
// 核心工具模組：格式化函式、UI 工具、模式切換、localStorage 管理
// 依賴：全域 HTML 元素、TRACKS/TABS 常數（定義於 index.html）
// ─────────────────────────────────────────────────────────

function pad(n){return String(n).padStart(2,'0')}
function todayStr(){ const d=new Date(); return `${d.getFullYear()}/${pad(d.getMonth()+1)}/${pad(d.getDate())}`; }

// ─── TOAST 輕量通知（取代 alert）─────────────────────────
function toast(msg,type='info'){
  const colors={info:'bg-slate-800',success:'bg-emerald-600',warn:'bg-amber-500',error:'bg-rose-600'};
  const el=document.createElement('div');
  el.className=`${colors[type]||colors.info} text-white text-xs font-bold px-4 py-2.5 rounded-full shadow-lg fade-in`;
  el.textContent=msg;
  document.getElementById('toastBox').appendChild(el);
  setTimeout(()=>{ el.style.transition='opacity .3s'; el.style.opacity='0'; setTimeout(()=>el.remove(),300); },2600);
}

// ─── 資安工具（v9.1）─────────────────────────────────────
// 規則：任何「使用者輸入 / localStorage / 外部 API / AI 回應」字串插進 innerHTML 前，一律經過 esc()
const ESC_MAP={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;'};
function esc(s){ return s==null?'':String(s).replace(/[&<>"'`]/g,c=>ESC_MAP[c]); }
// cleanDeep：儲存資料關卡 — 剝除 HTML 特殊字元、限制長度/深度、丟棄原型鏈鍵名
function cleanDeep(v,depth=0){
  if(depth>8) return null;
  if(typeof v==='string') return v.replace(/[<>"'`]/g,'').slice(0,2000);
  if(typeof v==='number') return Number.isFinite(v)?v:0;
  if(typeof v==='boolean'||v==null) return v;
  if(Array.isArray(v)) return v.slice(0,1000).map(x=>cleanDeep(x,depth+1));
  if(typeof v==='object'){
    const o={};
    for(const k of Object.keys(v)){
      if(k==='__proto__'||k==='constructor'||k==='prototype') continue;
      o[k.replace(/[<>"'`]/g,'').slice(0,100)]=cleanDeep(v[k],depth+1);
    }
    return o;
  }
  return null;
}
// lsGet：唯一的 localStorage JSON 讀取入口（解析失敗 / 型別不符 → 回傳預設值）
function lsGet(key,fallback){
  try{
    const raw=localStorage.getItem(key);
    if(raw==null) return fallback;
    const v=cleanDeep(JSON.parse(raw));
    if(v==null||typeof v!==typeof fallback||Array.isArray(v)!==Array.isArray(fallback)) return fallback;
    return v;
  }catch(e){ return fallback; }
}
function lsGetStr(key){ try{ return cleanDeep(String(localStorage.getItem(key)||'')); }catch(e){ return ''; } }

// ─── 本機備份 / 還原（資料永遠不離開你的裝置；Worker token 不納入備份）────
function backupKeys(){ return [PF_KEY,UI_KEY,DARK_KEY,GOAL_KEY,ALERT_KEY,NW_KEY,PL_KEY,SF_KEY,DL_KEY]; }
function exportBackup(){
  const data={app:'kaku-finance-os',version:VERSION,exported:new Date().toISOString(),items:{}};
  backupKeys().forEach(k=>{ try{ const v=localStorage.getItem(k); if(v!=null) data.items[k]=v; }catch(e){} });
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,1)],{type:'application/json'}));
  a.download=`finance-os-backup-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  toast('💾 備份已下載（含個人持股，請勿上傳到公開位置）','success');
}
function importBackup(input){
  const f=input.files&&input.files[0]; input.value='';
  if(!f) return;
  if(f.size>2*1024*1024){ toast('檔案過大（上限 2MB）','error'); return; }
  const rd=new FileReader();
  rd.onload=()=>{
    try{
      const d=JSON.parse(rd.result);
      if(!d||d.app!=='kaku-finance-os'||!d.items||typeof d.items!=='object') throw new Error('不是本系統的備份檔');
      const allow=new Set(backupKeys());
      const clean=Object.entries(d.items).filter(([k,v])=>allow.has(k)&&typeof v==='string').map(([k,v])=>{
        if(k===DARK_KEY) return [k,v==='1'?'1':'0'];
        if(k===GOAL_KEY) return [k,cleanDeep(v)];
        return [k,JSON.stringify(cleanDeep(JSON.parse(v)))]; // 每筆先驗證可解析 + 清洗才寫入
      });
      if(!clean.length) throw new Error('備份檔沒有可還原的資料');
      if(!confirm(`將覆蓋本機 ${clean.length} 類資料（持股 / 淨資產 / 警報…），確定還原？`)) return;
      clean.forEach(([k,v])=>localStorage.setItem(k,v));
      toast('✅ 已還原，重新載入中…','success');
      setTimeout(()=>location.reload(),600);
    }catch(e){ toast('還原失敗：'+(e.message||'檔案無效'),'error'); }
  };
  rd.readAsText(f);
}

// ─── FORMAT HELPERS ──────────────────────────────────────
function fmtBig(v,unit){ // 數字 → 億 (TWD) 或 億美元
  const x=v/1e8;
  return x.toLocaleString('en-US',{maximumFractionDigits:0})+(unit||'億');
}
function fmtPct(v){ return v==null?'—':(v>=0?'+':'')+v.toFixed(1)+'%'; }
function daysAgo(n){ const d=new Date(); d.setDate(d.getDate()-n); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; }
function fmtNum(n){ return Math.round(n).toLocaleString('zh-TW'); }

// ─── RENDER HELPERS ──────────────────────────────────────
function card(inner,extra=''){ return `<div class="bg-white border border-slate-200 rounded-xl p-4 transition-shadow hover:shadow-sm ${extra}">${inner}</div>`; }
function badge(label,type='info'){
  const map={info:'bg-blue-100 text-blue-800',success:'bg-emerald-100 text-emerald-800',danger:'bg-red-100 text-red-800',warning:'bg-amber-100 text-amber-800'};
  return `<span class="text-xs font-bold px-2.5 py-0.5 rounded-full ${map[type]||map.info}">${label}</span>`;
}
function metaRow(icon,label,val){
  return `<div class="flex gap-2.5 py-2 border-b border-slate-100 last:border-0"><span class="text-base mt-0.5">${icon}</span><div><p class="text-xs text-slate-400">${label}</p><p class="text-sm text-slate-800 font-medium">${val}</p></div></div>`;
}
function pct(v){ return v==null?'—':(v>=0?'+':'')+v.toFixed(1)+'%'; }
function fmtDate(s){ return s?s.slice(5):''; }                       // YYYY-MM-DD → MM-DD

// ─── V7.0 判斷來源標籤（三分流）───────────────────────────
function srcBadge(type, date){
  const cfg={
    framework:{icon:'🧠',label:'框架推論',bg:'bg-blue-100',tc:'text-blue-700',conf:'MED'},
    data:{icon:'📊',label:'即時數據',bg:'bg-sky-100',tc:'text-sky-700',conf:'HIGH'},
    ai:{icon:'🤖',label:'AI 生成',bg:'bg-purple-100',tc:'text-purple-700',conf:'MED'}
  };
  const c=cfg[type]||cfg.framework;
  const ds=date?` · ${fmtDate(date)}`:'';
  const confCls=c.conf==='HIGH'?'text-emerald-600':c.conf==='MED'?'text-amber-600':'text-slate-400';
  return `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded ${c.bg} ${c.tc} ml-1 inline-flex items-center gap-1 shrink-0">${c.icon} ${c.label}<span class="${confCls} font-mono text-[9px]">[${c.conf}]${ds}</span></span>`;
}
function dataBadge(date){ return srcBadge('data', date); }
function staticBadge(src){ return srcBadge(src==='ai'?'ai':'framework'); }

// 台股慣例 紅漲綠跌：正→紅(rose) 負→綠(emerald)
function upCls(v){ return v==null?'text-slate-800':v>0?'text-rose-600':v<0?'text-emerald-600':'text-slate-500'; }
function toneCls(t){ return t==='good'?'bg-emerald-50 border-emerald-200 text-emerald-700':t==='bad'?'bg-rose-50 border-rose-200 text-rose-700':'bg-amber-50 border-amber-200 text-amber-700'; }
function signalPill(s){ return s?`<div class="rounded-lg border p-2.5 ${toneCls(s.tone)}"><p class="text-xs font-bold">${s.label}</p><p class="text-[11px] opacity-80 mt-0.5">${s.note}</p></div>`:''; }

// ─── API HELPERS ─────────────────────────────────────────
const API_VERSION='2026-10-21';              // 已移除 temperature 等取樣參數（此版本起送了會 400）
const PROXY_TOKEN_KEY='kaku_proxy_token';     // Worker 存取 token：只存本機，絕不寫進程式碼或備份
function getApiHeaders(){
  if(PROXY_URL){ // Worker 會自行補 anthropic-version / beta header，前端只送 token
    const h={'Content-Type':'application/json'};
    try{ const t=localStorage.getItem(PROXY_TOKEN_KEY); if(t) h['x-proxy-token']=t; }catch(e){}
    return h;
  }
  const k=document.getElementById('apiKey')?.value.trim()||'';
  return {'Content-Type':'application/json','x-api-key':k,'anthropic-version':API_VERSION,'anthropic-beta':'server-side-fallback-2026-07-01','anthropic-dangerous-direct-browser-access':'true'};
}
// 統一的 Claude 呼叫：90 秒超時、檢查 HTTP 狀態 / refusal / 截斷，只回傳文字區塊
async function callClaude(system,user,maxTokens=8000){
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),90000);
  try{
    const res=await fetch(getApiEndpoint(),{method:'POST',headers:getApiHeaders(),signal:ctrl.signal,
      body:JSON.stringify({model:MODEL,max_tokens:maxTokens,system,
        output_config:{effort:'low'},   // 結構化摘要任務：低 effort 即可，省 token 與延遲
        fallbacks:'default',            // 安全分類器拒答時由伺服器自動改用備援模型
        messages:[{role:'user',content:user}]})});
    let j; try{ j=await res.json(); }catch(e){ throw new Error(`API 回應無法解析（HTTP ${res.status}）`); }
    if(!res.ok||j.error) throw new Error((j.error&&j.error.message)||`HTTP ${res.status}`);
    if(j.stop_reason==='refusal') throw new Error('模型拒絕回應此請求');
    if(j.stop_reason==='max_tokens') throw new Error('輸出超過長度上限被截斷');
    return (j.content||[]).filter(b=>b.type==='text').map(b=>b.text).join('');
  }finally{ clearTimeout(timer); }
}
function setProxyToken(v){
  try{ v=String(v||'').trim(); if(v) localStorage.setItem(PROXY_TOKEN_KEY,v); else localStorage.removeItem(PROXY_TOKEN_KEY);
    toast(v?'🔐 Worker token 已存於本機':'已清除 Worker token','success'); }catch(e){ toast('無法儲存 token','error'); }
}
function getApiEndpoint(){ return PROXY_URL?`${PROXY_URL}/v1/messages`:'https://api.anthropic.com/v1/messages'; }
function isAIReady(){
  if(PROXY_URL) return true;
  const k=document.getElementById('apiKey')?.value.trim()||'';
  return k.startsWith('sk-ant-')&&k.length>20;
}
function checkApiKey(){
  if(PROXY_URL) return;
  const k=document.getElementById('apiKey')?.value.trim()||'';
  const st=document.getElementById('apiStatus');
  if(!st) return;
  if(k.startsWith('sk-ant-')&&k.length>20){ st.textContent='質化分析：AI'; st.className='text-xs text-emerald-400 font-mono'; }
  else if(k.length>0){ st.textContent='金鑰格式錯誤'; st.className='text-xs text-red-400 font-mono'; }
  else { st.textContent='質化分析：DB'; st.className='text-xs text-slate-600 font-mono'; }
}
// proxy 模式：側欄顯示「AI 已啟用」+ Worker 存取 token 欄（token 只存本機 localStorage）
(function initProxyUI(){
  if(!PROXY_URL) return;
  document.addEventListener('DOMContentLoaded',()=>{
    const sec=document.getElementById('apiKeySection');
    if(!sec) return;
    let has=false; try{ has=!!localStorage.getItem(PROXY_TOKEN_KEY); }catch(e){}
    sec.classList.remove('hidden');
    sec.innerHTML=`<div class="bg-emerald-900/30 border border-emerald-700 rounded-lg px-3 py-2">
      <p class="text-xs text-emerald-400 font-bold">✓ AI 分析（雲端代理）</p>
      <input id="proxyTok" type="password" autocomplete="off" placeholder="${has?'token 已設定（輸入可更換）':'Worker 存取 token（選填）'}"
        onchange="setProxyToken(this.value);this.value=''"
        class="mt-1.5 w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-white text-[10px] font-mono focus:outline-none focus:border-emerald-500">
    </div>`;
  });
})();

// ─── UI STATE ────────────────────────────────────────────
function toggleSidebar(show){
  const sb=document.getElementById('sidebar'), bd=document.getElementById('backdrop');
  const open = show===undefined ? sb.classList.contains('-translate-x-full') : show;
  sb.classList.toggle('-translate-x-full',!open);
  bd.classList.toggle('hidden',!open);
}
function toggleDark(){
  const isDark=document.documentElement.classList.toggle('dark');
  try{ localStorage.setItem(DARK_KEY,isDark?'1':'0'); }catch(e){}
  toast(isDark?'🌙 暗黑模式已開啟':'☀️ 已切換回亮色模式','info');
}
function goalSave(v){ try{ localStorage.setItem(GOAL_KEY,v); }catch(e){ toast('儲存空間不足，目標設定未存入','warn'); } }
// 合併寫入（保留 cmpA/cmpB/recent 等其他欄位）
function uiSave(patch){
  try{ const u=lsGet(UI_KEY,{}); Object.assign(u,{mode:appMode,ticker:document.getElementById('inp').value},patch||{});
    localStorage.setItem(UI_KEY,JSON.stringify(u)); }catch(e){}
}
function toggleGoal(force){
  const w=document.getElementById('goalWrap'); if(!w) return;
  const show=force===undefined?w.classList.contains('hidden'):force;
  w.classList.toggle('hidden',!show);
  document.getElementById('goalBtn').classList.toggle('bg-amber-100',show||!!document.getElementById('goalInp').value.trim()); // 有寫目標就亮起
  if(show) document.getElementById('goalInp').focus();
}
// ─── 快速選股 / 最近查詢 chip ─────────────────────────────
function addRecent(t){
  t=pfNorm(t); if(!t) return;
  const r=(lsGet(UI_KEY,{}).recent||[]).filter(x=>typeof x==='string'&&x!==t);
  uiSave({recent:[t,...r].slice(0,6)});
  renderPicks();
}
function renderPicks(){
  const chip=t=>`<button onclick="quickRun('${esc(t)}')" class="chip"><span class="font-mono">${esc(t.replace(/\.TW$/,''))}</span>${QNAME[t]?' '+esc(QNAME[t]):''}</button>`;
  const qp=document.getElementById('qp'); if(qp) qp.innerHTML=QUICK.map(chip).join('');
  const rp=document.getElementById('recentPicks'); if(!rp) return;
  const recent=(lsGet(UI_KEY,{}).recent||[]).map(pfNorm).filter(Boolean);
  rp.innerHTML=recent.length?`<p class="text-xs text-slate-400 mb-2 text-center">最近查詢</p><div class="flex gap-2 flex-wrap justify-center">${recent.map(chip).join('')}</div>`:'';
}
function uiRestore(){
  try{
    if(localStorage.getItem(DARK_KEY)==='1') document.documentElement.classList.add('dark');
    const u=lsGet(UI_KEY,{});
    if(u.ticker) document.getElementById('inp').value=pfNorm(u.ticker);
    const savedGoal=lsGetStr(GOAL_KEY);
    const goalEl=document.getElementById('goalInp'); if(goalEl) goalEl.value=savedGoal;
    toggleGoal(false);
    setMode(['portfolio','calc','networth','market','compare'].includes(u.mode)?u.mode:'stock');
  }catch(e){ setMode('stock'); }
}

// ─── QUICK RUN ───────────────────────────────────────────
function quickRun(t){ document.getElementById('inp').value=t; setMode('stock'); run(); }

// ─── PDF EXPORT ──────────────────────────────────────────
function exportPDF(){
  toast('準備列印 / PDF 匯出...','info');
  setTimeout(()=>window.print(),400);
}

// ─── PF LOAD/SAVE ────────────────────────────────────────
function pfLoad(){
  PF=lsGet(PF_KEY,{holdings:[],cash:0});
  if(!Array.isArray(PF.holdings)) PF.holdings=[];
  PF.holdings=PF.holdings.filter(h=>h&&typeof h==='object').map(h=>({...h,ticker:pfNorm(h.ticker),
    track:['core','satellite','defense'].includes(h.track)?h.track:'satellite',
    shares:Math.max(0,+h.shares||0),cost:Math.max(0,+h.cost||0)}));
  PF.cash=Math.max(0,+PF.cash||0);
}
function pfSave(){ try{ localStorage.setItem(PF_KEY,JSON.stringify(PF)); }catch(e){} }
// 代號白名單：只留英數 . - ^（擋掉所有 HTML/JS 特殊字元），長度上限 15
function pfNorm(t){ t=String(t||'').trim().toUpperCase().replace(/[^A-Z0-9.\-^]/g,'').slice(0,15); if(/^\d{4,6}[A-Z]?$/.test(t)) t+='.TW'; return t; }

// ─── SET MODE ────────────────────────────────────────────
// 6 個內部模式歸成 4 大分類；同分類的模式在標題列用切換鈕互換
const NAV_GROUP={stock:'stock',compare:'stock',portfolio:'assets',networth:'assets',market:'market',calc:'calc'};
const SUB_NAV={stock:[['stock','個股分析'],['compare','雙股比較']],assets:[['portfolio','我的持股'],['networth','淨資產']]};
const MODE_HEAD={
  stock:['📈 個股分析','輸入代號，六個面向一次看完'],
  compare:['⚖️ 雙股比較','並排雷達圖 · 估值與關鍵指標對比'],
  portfolio:['💼 我的持股','核心-衛星雙軌制 ｜ 資料只存本機'],
  networth:['💰 淨資產','每月快照 · 趨勢 · 配置健診 ｜ 資料只存本機'],
  market:['🌍 市場','台股溫度計 · 匯率 · 加密貨幣'],
  calc:['🧮 試算','複利 · 定期定額 · 72 法則 · 台灣定存'],
};
const PANEL_OF={portfolio:'portfolio',calc:'calcPanel',networth:'networthPanel',market:'marketPanel',compare:'comparePanel'};
function setMode(m){
  if(!MODE_HEAD[m]) m='stock';
  if(appMode==='market'&&m!=='market'&&mktTimerId){ clearInterval(mktTimerId); mktTimerId=null; }
  appMode=m;
  uiSave();
  const grp=NAV_GROUP[m];
  document.querySelectorAll('[data-nav]').forEach(b=>b.classList.toggle('active',b.dataset.nav===grp));
  const sub=document.getElementById('subNav'), subs=SUB_NAV[grp];
  sub.classList.toggle('hidden',!subs); sub.classList.toggle('flex',!!subs);
  sub.innerHTML=subs?subs.map(([k,l])=>`<button onclick="setMode('${k}')" class="sub-btn${k===m?' active':''}">${l}</button>`).join(''):'';
  Object.values(PANEL_OF).forEach(id=>document.getElementById(id).classList.add('hidden'));
  document.getElementById('stockBar').classList.toggle('hidden', m!=='stock');
  const showRes=m==='stock'&&!!curData;
  document.getElementById('welcome').classList.toggle('hidden', m!=='stock'||showRes);
  document.getElementById('results').classList.toggle('hidden', !showRes);
  document.getElementById('results').classList.toggle('flex', showRes);
  if(showRes) renderResultsHead();
  else { document.getElementById('hTitle').textContent=MODE_HEAD[m][0]; document.getElementById('hSub').textContent=MODE_HEAD[m][1]; }
  if(PANEL_OF[m]) document.getElementById(PANEL_OF[m]).classList.remove('hidden');
  if(m==='portfolio') renderPortfolio();
  else if(m==='calc') renderCalc();
  else if(m==='networth') renderNetworth();
  else if(m==='market') renderMarket();
  else if(m==='compare') renderComparePanel();
  toggleSidebar(false);
}

// ─── TAB SWITCH ──────────────────────────────────────────
function switchTab(i){
  curTab=i;
  document.querySelectorAll('.tab-btn').forEach((b,j)=>{
    b.classList.toggle('border-blue-600',j===i);
    b.classList.toggle('text-blue-700',j===i);
    b.classList.toggle('border-transparent',j!==i);
    b.classList.toggle('text-slate-400',j!==i);
  });
  renderTabContent(curData,i);
}
