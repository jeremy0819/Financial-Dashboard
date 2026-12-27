// ─── live.js ─────────────────────────────────────────────
// 即時層：盤中報價（Fugle 富果官方行情 API，免費金鑰每分鐘 60 次）、自動更新節奏、資料時間標示
//   金鑰只存 localStorage，只送往 api.fugle.tw；不進備份檔、不進 git
//   沒有金鑰時：台股用 FinMind 日收盤，收盤後自動換成當天資料；匯率與加密貨幣每分鐘更新
// 依賴：core.js、analysis.js（sma, adjSplit）、portfolio.js（pfPrices）
// ─────────────────────────────────────────────────────────
const FUGLE='https://api.fugle.tw/marketdata/v1.0/stock/intraday/', FUGLE_KEY='kaku_fugle_key', TAIEX_ID='IX0001';
const LIVE={q:new Map(),idx:null,bars:null,barsAt:0,at:0,date:null,err:'',backoff:0,next:0,done:'',busy:false,extraAt:0,dailyAt:0,sent:[],retry:0,retryAt:Date.now()};
const fugleKey=()=>lsGetStr(FUGLE_KEY).trim();

// ─── 台股時段（一律用台北時間，人在國外也正確）─────────────
function twNow(){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return {date:`${p.year}-${p.month}-${p.day}`,min:+p.hour*60+ +p.minute,weekend:p.weekday==='Sat'||p.weekday==='Sun'};
}
function liveSession(){ const n=twNow(); return n.weekend?'weekend':n.min<540?'pre':n.min<=812?'open':'closed'; }   // 09:00–13:30，多留兩分鐘收最後一盤
const liveClock=t=>new Date(t).toLocaleTimeString('zh-TW',{hour12:false,timeZone:'Asia/Taipei'});

// ─── Fugle ───────────────────────────────────────────────
async function fugleGet(path,key){
  LIVE.sent.push(Date.now());
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),8000);
  try{
    const r=await fetch(FUGLE+path,{headers:{'X-API-KEY':key||fugleKey()},signal:ctrl.signal});
    if(r.status===401||r.status===403) throw new Error('Fugle 金鑰無效');
    if(r.status===429){ LIVE.backoff=Date.now()+60000; throw new Error('超過每分鐘 60 次上限，一分鐘後自動再試'); }
    if(!r.ok) throw new Error('Fugle 回應異常（'+r.status+'）');
    return await r.json();
  }catch(e){ throw new Error(e.name==='AbortError'?'Fugle 逾時':e instanceof TypeError?'連不上 Fugle':e.message); }
  finally{ clearTimeout(timer); }
}
// 外部資料關卡：只取數字與日期，其他欄位一律不用
function liveParse(j){
  const n=v=>Number.isFinite(+v)&&+v>0?+v:null; if(!j||typeof j!=='object') return null;
  const price=n(j.closePrice)??(j.isTrial?null:n(j.lastPrice)), date=/^\d{4}-\d{2}-\d{2}$/.test(j.date||'')?j.date:null; if(!price||!date) return null;   // 試撮價不是成交價，不採用
  return {price,date,ref:n(j.referencePrice)??n(j.previousClose),at:n(j.lastUpdated)?+j.lastUpdated/1000:Date.now(),open:n(j.openPrice),high:n(j.highPrice),low:n(j.lowPrice),vol:n(j.total&&j.total.tradeVolume),value:n(j.total&&j.total.tradeValue)};
}
// 把盤中價接到日線後面：同一天就換掉最後一根，新的一天就加一根
function liveSeries(closes,lastDate,q){ const c=closes.slice(); if(lastDate&&q.date<lastDate) return null; if(lastDate===q.date&&c.length) c[c.length-1]=q.price; else c.push(q.price); return adjSplit(c).c; }
function liveApply(t,q){
  LIVE.q.set(t,q); const p=pfPrices[t]||{closes:[],mas:[]}, base=p.dayCloses||p.closes||[], c=liveSeries(base,p.dayDate||p.date,q); if(!c) return;
  const ma20=avgN(c,20), chg=q.ref?q.price-q.ref:null;
  pfPrices[t]={...p,dayCloses:base,dayDate:p.dayDate||p.date||null,price:q.price,date:q.date,chg,chgPct:q.ref?chg/q.ref*100:null,ma20,maDist:ma20?(q.price/ma20-1)*100:null,closes:c.slice(-60),mas:sma(c,20).slice(-60),live:q.at};
}
// 個股頁：直接更新畫面上的分析物件（指標、均線、結論一起重算）
function liveTouch(r,q){
  const t=r.tech; if(!r.isTW) return;
  if(!r._day) r._day={full:t?t.full:[],date:r.priceDate,labels:t?t.labels:[]};
  const c=liveSeries(r._day.full,r._day.date,q); if(!c) return;
  r.price=q.price; r.priceStr='NT$'+q.price.toLocaleString(); r.asOf=q.date; r.live=q.date===twNow().date&&liveSession()==='open'?q.at:null; r.hi=q.high; r.lo=q.low;
  if(q.ref){ r.change=q.price-q.ref; r.changePct=r.change/q.ref*100; }
  if(r.ttmEps) r.per=+(q.price/r.ttmEps).toFixed(2);
  if(t){ const N=Math.min(120,c.length), sl=a=>a.slice(-N); r.tech={...t,full:c,close:sl(c),labels:(q.date===r._day.date?r._day.labels:[...r._day.labels,q.date]).slice(-N)}; [5,10,20,60,120].forEach(n=>{ r.tech['ma'+n]=sl(sma(c,n)); });
    const m=avgN(c,20); r.maDist=m?(q.price/m-1)*100:null; r.signals.tech=techSignal(c)||r.signals.tech; }
}
function liveIndex(q){
  LIVE.idx=q; const m=mktTempData; if(!m) return; if(!m._day) m._day={c:m.closes||[],d:m.dailyDate,l:m.dates||[]};
  const c=liveSeries(m._day.c,m._day.d,q); if(!c) return; const m60=avgN(c,60);
  Object.assign(m,{taiex:q.price,date:q.date,closes:c,dates:c.length>m._day.l.length?[...m._day.l,q.date]:m._day.l,taiexChg:q.ref?q.price-q.ref:m.taiexChg,taiexPct:q.ref?(q.price/q.ref-1)*100:m.taiexPct,deviation:m60?(q.price/m60-1)*100:m.deviation,live:q.date===twNow().date&&liveSession()==='open'?q.at:0});
}

// ─── 更新節奏 ─────────────────────────────────────────────
function liveTickers(){ const a=appMode==='stock'?[curTicker]:appMode==='home'?hmList().map(x=>x.t):appMode==='portfolio'?PF.holdings.map(h=>h.ticker):[]; return [...new Set(a)].filter(t=>t&&isTWt(t)).slice(0,40); }
const liveEvery=n=>Math.max(15,Math.ceil((n+2)/50*60));   // 依檔數自動拉長間隔，留在每分鐘 60 次以內
async function livePoll(force){
  if(LIVE.busy||!fugleKey()||Date.now()<LIVE.backoff) return;
  const list=liveTickers(), ses=liveSession(), sig=twNow().date+ses+list.join();
  if(!force&&ses!=='open'&&LIVE.done===sig) return;   // 非盤中只需要抓一次最後成交價
  // 額度帳本：過去 60 秒已送出的 + 這輪要送的不能超過 58
  LIVE.sent=LIVE.sent.filter(t=>Date.now()-t<60000); if(LIVE.sent.length+list.length+2>58){ LIVE.next=LIVE.sent[0]+60000; return; }
  LIVE.busy=true; LIVE.next=Date.now()+liveEvery(list.length)*1000;
  try{
    liveIndexSet(await fugleGet('quote/'+TAIEX_ID));
    let bad='';
    for(let i=0;i<list.length;i+=5) await Promise.all(list.slice(i,i+5).map(async t=>{ try{ const q=liveParse(await fugleGet('quote/'+encodeURIComponent(t.replace(/\.TWO?$/,'')))); if(q) liveApply(t,q); }catch(e){ if(!/（404）/.test(e.message)) bad=e.message; } }));
    if(appMode==='home'&&Date.now()-LIVE.barsAt>55000){ LIVE.barsAt=Date.now(); const j=await fugleGet('candles/'+TAIEX_ID+'?timeframe=5').catch(()=>null);
      if(j&&Array.isArray(j.data)) LIVE.bars={date:String(j.date).slice(0,10),pts:j.data.map(b=>[String(b.date).slice(11,16),+b.close]).filter(b=>/^\d\d:\d\d$/.test(b[0])&&b[1]>0)}; }
    LIVE.err=bad; LIVE.at=Date.now(); LIVE.done=sig;
  }catch(e){ LIVE.err=e.message; }
  finally{ LIVE.busy=false; liveRender(); }
}
function liveIndexSet(j){ const q=liveParse(j); if(q){ LIVE.date=q.date; liveIndex(q); } }
// 每 5 秒檢查一次有沒有該做的事；分頁在背景時全部暫停
async function liveTick(){
  if(document.hidden) return; const now=Date.now(), n=twNow(), ses=liveSession();
  if(now>=LIVE.next) livePoll();
  if(appMode==='home'&&now-LIVE.extraAt>60000){ LIVE.extraAt=now; mktCache=null; fetchMktData().then(()=>{ if(appMode==='home') hmPaint(); }); }
  // FinMind 限流時會缺幾項：總覽與資產顧問每 90 秒補抓一次，最多四次（抓到的有快取，不會重打）
  const hm=appMode==='home', adv=advOn(); if((hm&&!HM.loading||adv&&!ADV.loading)&&LIVE.retry<4&&now-LIVE.retryAt>90000&&(hmGaps(hm?hmList().map(x=>x.t):heldList())||adv&&heldList().some(t=>isTWt(t)&&!factsAll()[t]))){ LIVE.retry++; LIVE.retryAt=now; hm?hmLoad():advLoad(); }
  // 收盤後 FinMind 會陸續補上當天資料：還沒拿到就每 15 分鐘再問一次
  const d=(mktTempData&&mktTempData.dailyDate)||''; if(ses==='closed'&&d&&d<n.date&&now-LIVE.dailyAt>15*60000){ if(LIVE.dailyAt){ LIVE.dailyAt=now; await fetchMarketIndicators(true).catch(()=>null); await pfRefresh(liveTickers(),true); liveRender(); } else LIVE.dailyAt=now; }
}
function liveRender(){
  checkAlerts();
  if(appMode==='home') hmPaint(); else if(appMode==='portfolio') pfRecompute();
  else if(appMode==='market'&&mktTempData) renderTemp(mktTempData);
  else if(appMode==='stock'&&curData&&curData.real){ const q=LIVE.q.get(curTicker); if(q&&(document.activeElement||{}).id!=='goalInp'){ liveTouch(curData.real,q); const was=curData.view.score; curData.view=buildView(curData.real); renderHero(); if(curData.view.score!==was) renderTabContent(curData,curTab); } }
}
function liveStart(){ setInterval(liveTick,5000); liveTick(); document.addEventListener('visibilitychange',()=>{ if(!document.hidden) liveTick(); }); }

// ─── 狀態列與設定 ─────────────────────────────────────────
function liveStatus(){
  const ses=liveSession(), day=(mktTempData&&mktTempData.date)||LIVE.date, d=day?fmtDate(day):'';
  if(!fugleKey()) return {tone:'na',text:d?`台股為 ${d} 收盤價`:'讀取台股收盤價',btn:'開啟盤中即時'};
  if(LIVE.err) return {tone:'bad',text:LIVE.err,btn:'設定'};
  if(!LIVE.at) return {tone:'na',text:'連線中',btn:''};
  if(ses==='open'&&LIVE.date===twNow().date) return {tone:'live',text:`盤中即時，${liveClock(LIVE.at)} 更新`,btn:''};
  return {tone:'good',text:(ses==='open'?'今天休市':ses==='pre'?'還沒開盤':ses==='weekend'?'週末休市':'已收盤')+`，${d} 最後成交價`,btn:''};
}
function liveBadge(){ const s=liveStatus(); return `<span class="live"><i class="live-dot ${s.tone}"></i>${esc(s.text)}${s.btn?`<button class="link" onclick="liveSetup()">${s.btn}</button>`:''}</span>`; }
function liveSetup(){
  menuToggle(false); const d=document.getElementById('liveDlg'), has=!!fugleKey();
  d.innerHTML=`<h2 class="h mb-2">台股盤中即時報價</h2>
    <p class="mb-3">用富果（Fugle）的官方行情 API，免費方案每分鐘 60 次，涵蓋上市櫃股票、ETF 與加權指數。</p>
    <ol class="mb-3" style="padding-left:1.3em;list-style:decimal"><li>到 <a class="link" href="https://developer.fugle.tw/account/keys" target="_blank" rel="noopener noreferrer">Fugle 開發者網站</a>登入並申請行情金鑰。</li><li>把金鑰貼在下面。</li></ol>
    <input id="fugleInp" autofocus class="fld" style="width:100%" type="password" autocomplete="off" spellcheck="false" aria-label="Fugle 行情 API 金鑰" placeholder="${has?'已設定，貼上新的可更換':'貼上金鑰'}" onkeydown="if(event.key==='Enter')liveSaveKey()">
    <p class="text-xs c-mute mt-2" id="fugleMsg">金鑰只存在這台裝置的瀏覽器，只會送到 api.fugle.tw，備份檔也不會包含它。</p>
    <div class="flex gap-2 mt-4"><button class="btn pri" id="fugleBtn" onclick="liveSaveKey()">驗證並開啟</button><button class="btn" onclick="this.closest('dialog').close()">取消</button>${has?'<button class="btn" style="margin-left:auto" onclick="liveForget()">移除金鑰</button>':''}</div>`;
  d.showModal();
}
async function liveSaveKey(){
  const v=document.getElementById('fugleInp').value.trim(), msg=t=>{ const m=document.getElementById('fugleMsg'); m.textContent=t; m.className='text-xs c-bad mt-2'; }, btn=document.getElementById('fugleBtn');
  if(!/^[A-Za-z0-9+/=_.\-]{16,300}$/.test(v)) return msg('這不像是金鑰，請確認有沒有多複製到空白或引號。');
  btn.disabled=true; btn.textContent='驗證中';
  try{ await fugleGet('quote/'+TAIEX_ID,v); localStorage.setItem(FUGLE_KEY,v); Object.assign(LIVE,{err:'',next:0,done:'',backoff:0}); document.getElementById('liveDlg').close(); toast('盤中即時已開啟'); livePoll(true); }
  catch(e){ msg(e.message+'，沒有存入。'); btn.disabled=false; btn.textContent='驗證並開啟'; }
}
function liveForget(){ try{ localStorage.removeItem(FUGLE_KEY); }catch(e){} LIVE.q.clear(); Object.assign(LIVE,{err:'',at:0,bars:null,idx:null}); document.getElementById('liveDlg').close(); toast('已移除金鑰，改回日收盤'); setTimeout(()=>location.reload(),500); }
