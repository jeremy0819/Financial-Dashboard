// ─── core.js ─────────────────────────────────────────────
// 核心工具模組：格式化函式、UI 工具、模式切換、localStorage 管理
// 依賴：全域 HTML 元素、TRACKS/TABS 常數（定義於 index.html）
// ─────────────────────────────────────────────────────────

function pad(n){return String(n).padStart(2,'0')}
function todayStr(){ const d=new Date(); return `${d.getFullYear()}/${pad(d.getMonth()+1)}/${pad(d.getDate())}`; }

// ─── TOAST 輕量通知（取代 alert）─────────────────────────
function toast(msg,type='info'){
  const el=document.createElement('div');
  el.className='toast fade-in '+(['warn','error'].includes(type)?type:'');
  el.textContent=msg;
  document.getElementById('toastBox').appendChild(el);
  setTimeout(()=>{ el.style.transition='opacity .3s'; el.style.opacity='0'; setTimeout(()=>el.remove(),300); },3000);
}
// 目前主題的實際色值（canvas / Chart.js 不吃 CSS 變數）
function cv(name){ return getComputedStyle(document.documentElement).getPropertyValue('--'+name).trim()||'#888'; }
function alpha(hex,a){ const h=hex.replace('#',''); return /^[0-9a-f]{6}$/i.test(h)?`rgba(${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)},${a})`:hex; }
function chartTheme(){ if(typeof Chart==='undefined') return;
  Chart.defaults.color=cv('ink-2'); Chart.defaults.borderColor=cv('line-2'); Chart.defaults.font.family="'Barlow Semi Condensed','Noto Sans TC',sans-serif"; Chart.defaults.font.size=12;
  Chart.defaults.plugins.legend.labels.boxWidth=10; Chart.defaults.plugins.legend.labels.boxHeight=2; }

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
function backupKeys(){ return [PF_KEY,UI_KEY,DARK_KEY,GOAL_KEY,ALERT_KEY,NW_KEY,PL_KEY,SF_KEY,DL_KEY,RP_KEY,PLAN_KEY]; }
function exportBackup(){
  const data={app:'kaku-finance-os',version:VERSION,exported:new Date().toISOString(),items:{}};
  backupKeys().forEach(k=>{ try{ const v=localStorage.getItem(k); if(v!=null) data.items[k]=v; }catch(e){} });
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,1)],{type:'application/json'}));
  a.download=`finance-os-backup-${new Date().toISOString().slice(0,10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  toast('備份已下載（含個人持股，請勿上傳到公開位置）','success');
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
      toast('已還原，重新載入中…','success');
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
function card(inner,extra=''){ return `<div class="sheet ${extra}">${inner}</div>`; }
function metaRow(label,val){ return `<div class="py-2 border-b border-slate-100 last:border-0"><p class="text-xs text-slate-400">${label}</p><p>${val}</p></div>`; }
function pct(v){ return v==null?'—':(v>=0?'+':'')+v.toFixed(1)+'%'; }
function fmtDate(s){ return s?s.slice(5):''; }                       // YYYY-MM-DD → MM-DD

// ─── 來源標籤：每個結論都標明是「數據」「規則」還是「AI / 人工觀點」────
function srcBadge(type,date){
  const L={framework:'規則推算',data:'FinMind',ai:'AI 生成',db:'人工觀點'}[type]||'規則推算';
  return `<span class="src">${L}${date?' '+esc(fmtDate(String(date))):''}</span>`;
}
function dataBadge(date){ return srcBadge('data',date); }

// 台股慣例 紅漲綠跌
function upCls(v){ return v==null?'c-flat':v>0?'c-up':v<0?'c-down':'c-flat'; }
function sgn(v,d=2,unit=''){ return v==null||!Number.isFinite(+v)?'—':(v>0?'+':'')+(+v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})+unit; }
function dot(tone){ return `<i class="dot ${tone==='bad'||tone==='danger'?'dot-bad':tone==='warn'?'dot-warn':tone==='good'?'':'dot-na'}"></i>`; }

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
    toast(v?'Worker token 已存於本機':'已清除 Worker token','success'); }catch(e){ toast('無法儲存 token','error'); }
}
function getApiEndpoint(){ return PROXY_URL?`${PROXY_URL}/v1/messages`:'https://api.anthropic.com/v1/messages'; }
function isAIReady(){
  if(PROXY_URL) return true;
  const k=document.getElementById('apiKey')?.value.trim()||'';
  return k.startsWith('sk-ant-')&&k.length>20;
}
// proxy 模式：設定選單顯示「AI 已啟用」+ Worker 存取 token 欄（token 只存本機 localStorage）
(function initProxyUI(){
  if(!PROXY_URL) return;
  document.addEventListener('DOMContentLoaded',()=>{
    const sec=document.getElementById('apiKeySection');
    if(!sec) return;
    let has=false; try{ has=!!localStorage.getItem(PROXY_TOKEN_KEY); }catch(e){}
    sec.classList.remove('hidden');
    sec.innerHTML=`<p style="margin-bottom:0">AI 分析已啟用</p><div style="padding:4px 10px 6px"><input id="proxyTok" type="password" autocomplete="off" aria-label="Worker 存取 token" placeholder="${has?'token 已設定，輸入可更換':'Worker 存取 token（選填）'}"
        onchange="setProxyToken(this.value);this.value=''" class="w-full border border-slate-200 rounded px-2 py-1.5 text-xs" style="background:var(--paper)"></div>`;
  });
})();

// ─── 設定選單 / 主題 ─────────────────────────────────────
function menuToggle(show){
  const p=document.getElementById('menuPop'); const open=show===undefined?p.hidden:show;
  p.hidden=!open; document.getElementById('menuBtn').setAttribute('aria-expanded',String(open));
}
function toggleDark(){
  const isDark=document.documentElement.classList.toggle('dark');
  try{ localStorage.setItem(DARK_KEY,isDark?'1':'0'); }catch(e){}
  chartTheme(); refreshView();
}
function refreshView(){ const t=curTab; setMode(appMode); if(appMode==='stock'&&curData) switchTab(t); }
function goalSave(v){ try{ localStorage.setItem(GOAL_KEY,cleanDeep(String(v))); }catch(e){ toast('儲存空間不足，沒有存入','warn'); } }
// 合併寫入（保留 cmpA/cmpB/recent 等其他欄位）
function uiSave(patch){
  try{ const u=lsGet(UI_KEY,{}); Object.assign(u,{mode:appMode},patch||{}); localStorage.setItem(UI_KEY,JSON.stringify(u)); }catch(e){}
}

// ─── 全站搜尋（代號或中文名；最近查詢 / 我的持股 / 常用）────────
const SYM={list:null,loading:null}; let searchSel=-1, searchHits=[];
function symName(t){ const h=PF.holdings.find(x=>x.ticker===t&&x.name), s=SYM.list&&SYM.list.find(x=>x[0]===t); return QNAME[t]||(h&&h.name)||(pfPrices[t]&&pfPrices[t].name)||(DB[t]&&DB[t].co.split(' ')[0])||(s&&s[1])||''; }
// 全市場代號表：第一次真的需要時才抓一次
function symLoad(){
  if(SYM.list) return Promise.resolve(SYM.list);
  if(!SYM.loading) SYM.loading=fmGet('TaiwanStockInfo','',daysAgo(30),{silent:true}).then(rows=>{
    const m=new Map(); rows.forEach(r=>{ if(r.type==='emerging'||!/^\d{4,6}[A-Z]?$/.test(r.stock_id||'')) return; const k=r.stock_id+(r.type==='tpex'?'.TWO':'.TW'); if(!m.has(k)) m.set(k,[k,r.stock_name||'',r.industry_category||'']); });   // [代號, 名稱, 產業]
    if(m.size) SYM.list=[...m.values()]; SYM.loading=null; return SYM.list||[]; });
  return SYM.loading;
}
function searchFind(q){
  const uq=q.toUpperCase(), seen=new Set(), out=[];
  const add=(t,n)=>{ if(!t||seen.has(t)) return; if(t.startsWith(uq)||(n&&n.toUpperCase().includes(uq))){ seen.add(t); out.push([t,n]); } };
  PF.holdings.forEach(h=>add(h.ticker,h.name)); Object.keys(QNAME).forEach(t=>add(t,QNAME[t]));
  (SYM.list||[]).forEach(([t,n])=>{ if(out.length<40) add(t,n); });
  return out.sort((a,b)=>(b[0].replace(/\.TWO?$/,'')===uq||b[1]===q)-(a[0].replace(/\.TWO?$/,'')===uq||a[1]===q)).slice(0,8);
}
function searchOpen(){
  const el=document.getElementById('inp'), q=el.value.trim(), pop=document.getElementById('searchPop'); searchSel=-1;
  const item=([t,n],i)=>`<button class="pop-item" data-i="${i}" onmousedown="event.preventDefault()" onclick="searchGo('${esc(t)}')"><b>${esc(t.replace(/\.TWO?$/,''))}</b><span>${esc(n)}</span><small>${/\.TWO$/.test(t)?'上櫃':/\.TW$/.test(t)?'':'美股'}</small></button>`;
  if(!q){
    const rec=(lsGet(UI_KEY,{}).recent||[]).map(pfNorm).filter(Boolean).slice(0,4).map(t=>[t,symName(t)]);
    const pop0=QUICK.filter(t=>!rec.some(r=>r[0]===t)).slice(0,5).map(t=>[t,QNAME[t]||'']);
    searchHits=[...rec,...pop0];
    pop.innerHTML=(rec.length?'<h4>最近查詢</h4>'+rec.map(item).join(''):'')+'<h4>常用</h4>'+pop0.map((x,i)=>item(x,i+rec.length)).join('');
  } else {
    searchHits=searchFind(q);
    pop.innerHTML=searchHits.length?searchHits.map(item).join(''):`<h4>${SYM.list?'找不到，按 Enter 直接查這個代號':'搜尋中'}</h4>`;
    if(!SYM.list&&searchHits.length<3) symLoad().then(()=>{ if(document.activeElement===el&&el.value.trim()===q) searchOpen(); });
  }
  pop.hidden=false; el.setAttribute('aria-expanded','true');
}
function searchClose(){ document.getElementById('searchPop').hidden=true; document.getElementById('inp').setAttribute('aria-expanded','false'); }
function searchKey(e){
  const items=[...document.querySelectorAll('#searchPop .pop-item')];
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); if(!items.length) return;
    searchSel=(searchSel+(e.key==='ArrowDown'?1:-1)+items.length)%items.length; items.forEach((b,i)=>b.classList.toggle('on',i===searchSel)); }
  else if(e.key==='Escape'){ searchClose(); e.target.blur(); }
  else if(e.key==='Enter') searchSubmit(e.target.value.trim());
}
// 代號或中文名稱 → 標準代號；找不到回傳空字串
async function symResolve(q){
  let hit=searchFind(q); const exact=h=>h.find(([t,n])=>t.replace(/\.TWO?$/,'')===q.toUpperCase()||t===q.toUpperCase()||n===q);
  if(!exact(hit)&&/[^\x00-\x7f]|^\d/.test(q)){ await symLoad(); hit=searchFind(q); }
  const pick=exact(hit)||(/[^\x00-\x7f]/.test(q)?hit[0]:null); return pick?pick[0]:pfNorm(q);
}
async function searchSubmit(q){
  if(searchSel>=0&&searchHits[searchSel]) return searchGo(searchHits[searchSel][0]);
  if(!q) return;
  const t=await symResolve(q);
  if(!t){ toast('找不到「'+q+'」，請改用代號查詢','warn'); return; }
  searchGo(t);
}
function searchGo(t){ const el=document.getElementById('inp'); el.value=''; el.blur(); searchClose(); quickRun(t); }

function addRecent(t){
  t=pfNorm(t); if(!t) return;
  const r=(lsGet(UI_KEY,{}).recent||[]).filter(x=>typeof x==='string'&&x!==t);
  uiSave({recent:[t,...r].slice(0,6)}); renderPicks();
}
function renderPicks(){
  const chip=t=>`<button onclick="quickRun('${esc(t)}')" class="chip"><b>${esc(t.replace(/\.TWO?$/,''))}</b>${esc(symName(t))}</button>`;
  const block=(h,a)=>a.length?`<p class="src" style="margin:0 0 8px">${h}</p><div class="flex gap-2 flex-wrap" style="margin-bottom:22px">${a.map(chip).join('')}</div>`:'';
  const recent=(lsGet(UI_KEY,{}).recent||[]).map(pfNorm).filter(Boolean);
  document.getElementById('recentPicks').innerHTML=block('最近查詢',recent);
  document.getElementById('qp').innerHTML=block('常用',QUICK.filter(t=>!recent.includes(t)));
}
// 還原：網址 #模式/代號 優先（重新整理會留在原頁），否則從總覽開始
function uiRestore(){
  chartTheme();
  let h=''; try{ h=decodeURIComponent(location.hash.slice(1)); }catch(e){} // 網址是外來輸入：格式錯誤就當作沒有
  const [m,t]=h.split('/');
  if(m==='stock'&&pfNorm(t)) return quickRun(pfNorm(t));
  if(m==='portfolio'&&t) pfActiveTab=PF_TABS.includes(t)?t:'holdings';
  setMode(m);
}

// ─── QUICK RUN ───────────────────────────────────────────
function quickRun(t){ t=pfNorm(t); if(!t) return; if(t!==curTicker) curData=null; curTicker=t; setMode('stock'); return run(t); }

// ─── PDF EXPORT ──────────────────────────────────────────
function exportPDF(){
  setTimeout(()=>window.print(),100);
}

// ─── PF LOAD/SAVE ────────────────────────────────────────
function pfLoad(){
  PF=lsGet(PF_KEY,{holdings:[],cash:0}); let moved=0;
  if(!Array.isArray(PF.holdings)) PF.holdings=[];
  PF.holdings=PF.holdings.filter(h=>h&&typeof h==='object').map(h=>({...h,ticker:pfNorm(h.ticker),name:h.name===h.ticker?'':h.name,
    track:!Object.keys(TRACKS).includes(h.track)?trackFor(pfNorm(h.ticker)):PF.v!==2&&h.track==='core'&&trackFor(pfNorm(h.ticker))==='overseas'?(moved++,'overseas'):h.track,   // v11.3 新增海外倉：原本放在核心的海外標的搬過去一次，之後照使用者的選擇
    shares:Math.max(0,+h.shares||0),cost:Math.max(0,+h.cost||0),cut:/^\d{4}-\d\d-\d\d$/.test(h.cut||'')?h.cut:undefined}));
  PF.cash=Math.max(0,+PF.cash||0); PF.v=2; if(moved){ pfSave(); toast(`${moved} 檔海外標的已從核心倉移到新的海外倉，可以在持股表格改回來`); }
  quoteLoad();   // 上次的收盤價先顯示，再於背景更新
}
function pfSave(){ try{ localStorage.setItem(PF_KEY,JSON.stringify(PF)); }catch(e){} }
// 代號白名單：只留英數 . - ^（擋掉所有 HTML/JS 特殊字元），長度上限 15
function pfNorm(t){ t=String(t||'').trim().toUpperCase().replace(/[^A-Z0-9.\-^]/g,'').slice(0,15); if(/^\d{4,6}[A-Z]?$/.test(t)) t+='.TW'; return t; }

// ─── SET MODE ────────────────────────────────────────────
// 7 個內部模式歸成 4 組；同組頁面用次導覽切換（資產組把持股分頁攤平成同一層）
const NAV_GROUP={home:'home',market:'home',stock:'stock',compare:'stock',portfolio:'assets',networth:'assets',calc:'calc'};
const SUB_NAV={home:[['home','儀表板'],['market','市場細節']],stock:[['stock','個股分析'],['compare','雙股比較']],
  assets:[['portfolio/holdings','持股'],['portfolio/advisor','資產顧問'],['portfolio/health','健診'],['portfolio/cash','收支'],['portfolio/decisions','決策紀錄'],['networth','淨資產']]};
const MODE_TITLE={home:'總覽',market:'市場',stock:'個股分析',compare:'雙股比較',portfolio:'我的持股',networth:'淨資產',calc:'試算'};
const PANEL_OF={home:'homePanel',portfolio:'portfolio',calc:'calcPanel',networth:'networthPanel',market:'marketPanel',compare:'comparePanel'};
function navTo(k){ const [m,t]=k.split('/'); if(t) pfActiveTab=t; setMode(m); }
function setMode(m){
  if(!Object.prototype.hasOwnProperty.call(MODE_TITLE,m)) m='home'; // 只認自己的模式名稱，擋掉 constructor、__proto__
  if(appMode==='market'&&m!=='market'&&mktTimerId){ clearInterval(mktTimerId); mktTimerId=null; }
  if(appMode!==m) window.scrollTo(0,0);
  appMode=m; uiSave();
  const grp=NAV_GROUP[m], key=m==='portfolio'?'portfolio/'+pfActiveTab:m, subs=SUB_NAV[grp];
  document.querySelectorAll('[data-nav]').forEach(b=>{ const on=b.dataset.nav===grp; b.classList.toggle('active',on); on?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'); });
  const sub=document.getElementById('subNav'); sub.classList.toggle('hidden',!subs);
  sub.innerHTML=subs?subs.map(([k,l])=>`<button onclick="navTo('${k}')" class="sub-btn${k===key?' active':''}">${l}</button>`).join(''):'';
  const res=m==='stock'&&!!curData;
  Object.entries(PANEL_OF).forEach(([k,id])=>document.getElementById(id).classList.toggle('hidden',k!==m));
  document.getElementById('welcome').classList.toggle('hidden',m!=='stock'||res);
  document.getElementById('results').classList.toggle('hidden',!res);
  const title=res?`${curData.co||curTicker} ${curTicker}`:MODE_TITLE[m];
  document.getElementById('hTitle').textContent=title; document.title=title+'｜個人財務 OS';
  try{ history.replaceState(null,'','#'+(m==='portfolio'?key:m==='stock'&&curTicker&&curData?'stock/'+curTicker:m)); }catch(e){}
  if(res) renderHero();
  LIVE.next=0;   // 換頁後馬上更新這一頁需要的標的
  ({home:renderHome,portfolio:renderPortfolio,calc:renderCalc,networth:renderNetworth,market:renderMarket,compare:renderComparePanel}[m]||(()=>{}))();
}

// ─── TAB SWITCH ──────────────────────────────────────────
function switchTab(i){
  curTab=i;
  document.querySelectorAll('.tab-btn').forEach((b,j)=>{ b.classList.toggle('on',j===i); b.setAttribute('aria-selected',String(j===i)); });
  renderTabContent(curData,i);
}
