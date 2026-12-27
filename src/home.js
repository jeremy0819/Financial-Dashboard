// ─── home.js ─────────────────────────────────────────────
// 總覽：即時儀表板。行情列 → 專家會診與大盤走勢 → 後續建議與資產配置 → 持股／觀察名單 → 新聞
//   只顯示真實資料：沒有持股就看觀察名單與大盤，不放示範組合
//   hmPaint() 只重畫內容有變的區塊，所以每次報價更新都可以直接呼叫
// 依賴：core / live / analysis / portfolio / frameworks / alerts / market / networth / experts
// ─────────────────────────────────────────────────────────
const HM={loading:false,view:'',chart:null,chartKey:'',mode:'',last:{},plan:0};

// ─── 清單：持股 + 觀察名單（存在 UI_KEY，隨備份走）──────────
const WATCH0=['2330.TW','0050.TW','2454.TW','2308.TW','2317.TW','2881.TW'], WATCH_MAX=20;
function watchGet(){ const w=lsGet(UI_KEY,{}).watch; return Array.isArray(w)?[...new Set(w.map(pfNorm).filter(Boolean))].slice(0,WATCH_MAX):WATCH0; }
function watchToggle(t){
  t=pfNorm(t); if(!t) return; const w=watchGet(), on=w.includes(t); if(!on&&w.length>=WATCH_MAX) return toast(`觀察名單最多 ${WATCH_MAX} 檔`,'warn');
  uiSave({watch:on?w.filter(x=>x!==t):[...w,t]}); toast(on?'已從觀察名單移除':'已加入觀察名單');
  if(appMode==='home'){ hmPaint(); if(!on) hmLoad(); } else if(appMode==='stock') renderHero();
}
const heldList=()=>[...new Set(PF.holdings.filter(h=>h.ticker&&h.shares>0).map(h=>h.ticker))];
function hmList(){ return [...new Set([...heldList(),...watchGet()])].map(t=>({t,name:symName(t)||t,held:heldList().includes(t)})); }
function hmCompute(){ // 沒有持股時，用使用者填的可投入金額試算配置
  const c=pfCompute(); if(c.gross>0) return c; const g=Math.max(0,+lsGet(UI_KEY,{}).plan||0); return {...c,gross:g,cash:g,byTrack:{core:0,overseas:0,satellite:0,defense:0,cash:g},planning:true};
}

// ─── 版面 ────────────────────────────────────────────────
function renderHome(){
  const el=document.getElementById('homePanel');
  if(!document.getElementById('hmGrid')){
    el.innerHTML=`<div class="ribbon" id="hmRibbon" aria-label="最新行情"></div>
      <div class="dash" id="hmGrid">
        <div class="dash-top"><div id="hmTotal"></div><div id="hmLive" class="no-print"></div></div>
        <div class="board b2"><section class="sheet" id="hmExperts" aria-label="專家會診"></section>
          <section class="sheet hm-ch"><div id="hmChartHead"></div><div class="hm-cv"><canvas id="cvHome" role="img" aria-label="加權指數走勢"></canvas></div><div id="hmChartFoot"></div></section></div>
        <div class="board b2 flip"><section class="sheet" id="hmAdvice" aria-label="後續建議"></section><section class="sheet" id="hmAlloc" aria-label="資產配置"></section></div>
        <section class="sheet hm-list" id="hmTable" aria-label="持股與觀察名單"></section>
        <section class="sheet" id="hmNews" aria-label="相關新聞"></section>
        <p class="foot">行情：FinMind 日收盤${'、'}Fugle 盤中（選用）。專家看法是固定規則推算，不是真人或 AI 的意見。僅供參考，非投資建議</p>
      </div>`;
    HM.chart=killChart(HM.chart); HM.chartKey='';
  }
  hmPaint(); hmLoad();
}
// 只在內容改變時更新；保留鍵盤焦點，正在輸入時不動
function hmPut(id,html){
  const e=document.getElementById(id); if(!e||e._h===html) return; const a=document.activeElement, inside=e.contains(a);
  if(inside&&a.tagName==='INPUT') return; const f=x=>[...x.querySelectorAll('button,a,input')], i=inside?f(e).indexOf(a):-1;
  e._h=html; e.innerHTML=html; if(i>=0){ const n=f(e)[i]; if(n) n.focus({preventScroll:true}); }
}
async function hmLoad(){
  if(HM.loading) return; HM.loading=true; const late=()=>{ if(appMode==='home') hmPaint(); }, list=hmList().map(x=>x.t);
  try{
    await Promise.all([ pfRefresh(list).then(()=>{ late(); checkAlerts(); }), fetchMarketIndicators().then(late).catch(()=>{}), fetchMktData().then(late), fetchMacro().then(late).catch(()=>{}) ]);
    for(let i=0;i<list.length;i+=2){ await Promise.all(list.slice(i,i+2).map(t=>fetchFacts(t).catch(()=>null))); late(); }
    await newsLoad(list.slice(0,6));
  }finally{ HM.loading=false; late(); }
}
function hmGaps(list){ const m=mktTempData||{}, M=factsAll()._macro||{}; return !m.taiex||m.instNet==null||m.pePctile==null||m.marginChg20==null||!M.fx||!M.bond||!M.spx||!M.sox||list.some(t=>(pfPrices[t]||{}).price==null)||heldList().some(t=>isTWt(t)&&!(pfPrices[t]||{}).industry); }
function hmPaint(){
  if(!document.getElementById('hmGrid')) return; const c=hmCompute(), A=allocPlan(c), rows=hmRows(c);
  hmPut('hmRibbon',hmRibbon()); hmPut('hmTotal',hmTotal(c)); hmPut('hmLive',liveBadge());
  hmPut('hmExperts',hmExperts(c)); hmChart();
  hmPut('hmAdvice',hmAdvice(c,A,rows)); hmPut('hmAlloc',hmAlloc(c,A)); hmPut('hmTable',hmTable(c,rows)); hmPut('hmNews',hmNews(c));
  HM.last=Object.fromEntries(rows.map(r=>[r.t,r.r&&r.r.price]));
}
const wait=()=>HM.loading?'…':'—';
function hmRibbon(){
  const m=mktTempData||{}, k=mktCache||{}, T=mktTempData&&calcMktTemp(mktTempData), M=factsAll()._macro||{};
  const twd=+(k.fx&&k.fx.rates&&k.fx.rates.TWD), btc=(k.crypto&&k.crypto.bitcoin)||{}, bc=+btc.usd_24h_change||+btc.twd_24h_change, sox=M.sox||[], x1=chgN(sox,1);
  const it=(l,v,e,c)=>`<button onclick='setMode("market")'><span>${l}</span><b>${v}</b>${e?`<em class="${c||''}">${e}</em>`:''}</button>`;
  return it('加權指數'+(m.date&&!m.live?' '+esc(fmtDate(m.date)):''),m.taiex?Math.round(m.taiex).toLocaleString():wait(),m.taiex?sgn(m.taiexPct,2,'%'):'',upCls(m.taiexPct))
    +it('三大法人買賣超',m.instNet!=null?sgn(m.instNet,0)+' 億':wait(),m.instNet5!=null?'五日 '+sgn(m.instNet5,0):'','c-mute')
    +it('台股溫度',T?T.score:wait(),T?T.level.label:'','c-flat')
    +it('費城半導體'+(M.usDate?' '+esc(fmtDate(M.usDate)):''),sox.length?Math.round(sox[sox.length-1]).toLocaleString():wait(),x1!=null?sgn(x1,2,'%'):'',upCls(x1))
    +it('美元',twd?twd.toFixed(2):wait(),twd?'台幣':'','c-mute')
    +it('比特幣',btc.usd?'$'+Math.round(btc.usd).toLocaleString():wait(),btc.usd?sgn(bc,1,'%'):'',upCls(bc));
}
function hmTotal(c){
  if(c.planning||!(c.gross>0)) return `<h2 class="dash-h">今天的市場與你的觀察名單</h2><p class="c-flat"><button class="link" onclick="setMode('portfolio')">填入持股</button>後，這裡會顯示總資產、今日損益，並針對你的部位給建議。</p>`;
  const miss=pfMissing(c).length, has=c.rows.some(r=>r.dayPL!=null);
  return `<div class="total"><span>總資產，新台幣</span><b>${Math.round(c.gross).toLocaleString()}</b>${has?`<em class="${upCls(c.dayPL)}">${dayLabel(c).trim()} ${sgn(c.dayPL,0)}　${sgn(c.dayPct,2,'%')}</em>`:''}${c.plPct!=null?`<em class="${upCls(c.pl)}">總損益 ${sgn(c.pl,0)}　${sgn(c.plPct,1,'%')}</em>`:''}</div>${miss&&!HM.loading?`<p class="src c-warn">有 ${miss} 檔沒抓到報價，沒有算進來。<button class="link" onclick="hmLoad();hmPaint()">再試一次</button></p>`:''}`;
}
function hmExperts(c){
  const E=marketExperts(mktTempData,c), V=marketVerdict(E), n=k=>E.filter(e=>e.st===k).length;
  if(HM.loading&&V.tone==='na') return `<h2 class="h">專家會診</h2><p class="c-mute mt-2">正在讀取大盤、匯率、美股與法人資料</p>`;
  return `<h2 class="h">專家會診：今天的市場 <span class="src">規則推算</span></h2><p class="act-h">${V.head}</p><p class="c-flat">${esc(V.sub)}${V.tone!=='na'?`　<span class="src">${n(1)} 多　${n(0)} 中性　${n(-1)} 空</span>`:''}</p>${expertGrid(E)}`;
}

// ─── 加權指數：盤中 5 分線 / 近三個月日線 ──────────────────
function hmMode(m){ HM.mode=m; hmChart(); }
function hmChart(){
  const m=mktTempData||{}, B=LIVE.bars&&LIVE.bars.pts.length>1?LIVE.bars:null, mode=B&&HM.mode!=='day'?'min':'day', D=m.closes||[];
  hmPut('hmChartHead',`<div class="flex items-center justify-between gap-3 flex-wrap"><h2 class="h">加權指數 <span class="src">${mode==='min'?esc(fmtDate(B.date))+' 五分鐘線':'近三個月日線'}</span></h2>${B?`<div class="seg" role="group" aria-label="走勢期間">${[['min','盤中'],['day','三個月']].map(([k,l])=>`<button class="${k===mode?'on':''}" aria-pressed="${k===mode}" onclick="hmMode('${k}')">${l}</button>`).join('')}</div>`:''}</div>
    ${m.taiex?`<p class="idx"><b>${m.taiex.toLocaleString(undefined,{maximumFractionDigits:0})}</b><em class="${upCls(m.taiexChg)}">${sgn(m.taiexChg,0)}　${sgn(m.taiexPct,2,'%')}</em></p>`:`<p class="c-mute mt-2">${HM.loading?'讀取中':'沒抓到加權指數，稍後會自動再試。'}</p>`}`);
  const N=Math.min(62,D.length), m20=D.length?avgN(D,20):null, m60=D.length?avgN(D,60):null;
  hmPut('hmChartFoot',m20&&m.taiex?`<p class="src">離月線 ${sgn((m.taiex/m20-1)*100,1,'%')}${m60?`，離季線 ${sgn((m.taiex/m60-1)*100,1,'%')}`:''}</p>`:'');
  const key=mode==='min'?'m'+B.date+B.pts.length+B.pts[B.pts.length-1][1]:'d'+N+(m.date||'')+m.taiex, theme=document.documentElement.classList.contains('dark'), k2=key+theme;
  if(HM.chartKey===k2||!N&&mode==='day') return; HM.chartKey=k2; HM.chart=killChart(HM.chart);
  const line=(label,data,c,w,x)=>({label,data,borderColor:cv(c),backgroundColor:cv(c),borderWidth:w,pointRadius:0,pointHoverRadius:4,tension:0,...x});
  const ref=mode==='min'?(LIVE.idx&&LIVE.idx.ref)||null:null, labels=mode==='min'?B.pts.map(p=>p[0]):(m.dates||[]).slice(-N).map(fmtDate);
  const ds=mode==='min'?[line('加權指數',B.pts.map(p=>p[1]),'s1',2,{fill:true,backgroundColor:alpha(cv('s1'),.09)}),...(ref?[line('昨收',B.pts.map(()=>ref),'ink-3',1,{borderDash:[4,4],pointHoverRadius:0})]:[])]
    :[line('收盤',D.slice(-N),'ink',2),line('月線',sma(D,20).slice(-N),'s1',1.4),line('季線',sma(D,60).slice(-N),'s2',1.4)];
  HM.chart=mkChart('cvHome',{type:'line',data:{labels,datasets:ds},options:{interaction:{mode:'index',intersect:false},plugins:{legend:{align:'start'},tooltip:{callbacks:{label:x=>`${x.dataset.label}　${Math.round(x.parsed.y).toLocaleString()}`}}},scales:{x:{grid:{display:false},ticks:{maxTicksLimit:7,maxRotation:0}},y:{position:'right',ticks:{maxTicksLimit:5}}}}});
}

// ─── 後續建議：警報 → 必須處理的部位 → 資金去向 → 值得看的標的 ───
function hmAdvice(c,A,rows){
  const out=[], add=(tone,b,s,go)=>out.push({tone,b,s,go}), sr=t=>`quickRun("${esc(t)}")`, T=mktTempData&&calcMktTemp(mktTempData), own=!c.planning;
  getAlerts().filter(alertHit).forEach(a=>add('bad',`${symName(a.ticker)||a.ticker} ${a.type==='above'?'漲到':'跌到'}你設的 ${a.targetPrice.toLocaleString()}`,`現價 ${pfPrices[a.ticker].price.toLocaleString()}`,sr(a.ticker)));
  A.sells.forEach(s=>add(s.bad?'bad':'warn',`${s.name} ${sellText(s)}${sellMore(s)}`,s.why,sr(s.t)));
  if(A.short) add('warn',`預備金還差 ${nt(A.short)}`,'補足之前不買股票','navTo("portfolio/holdings")');
  const pick=rows.filter(r=>!r.held&&r.V.act==='BUY'), top=pick.sort((a,b)=>b.V.score-a.V.score)[0];
  A.buys.forEach(b=>add(b.amt?'good':'warn',b.amt?`${ALLOC_NAME[b.k]}可以買進 ${nt(b.amt)}`:`${ALLOC_NAME[b.k]}先不補`,(b.amt>A.g*.1?`分三批，每批 ${nt(b.amt/3)}。`:'')+(b.k==='satellite'&&b.amt&&top?`觀察名單裡會診偏多的是 ${top.name}，單檔不超過 ${THRESHOLDS.SAT_POSITION_MAX}%`:b.why),b.k==='satellite'&&b.amt&&top?sr(top.t):'navTo("portfolio/holdings")'));
  if(A.ladder&&A.ladder.pool-A.ladder.go>1) add('na',`其餘 ${nt(A.ladder.pool-A.ladder.go)} 先留著，分檔投入`,A.ladder.text,own?'navTo("portfolio/advisor")':'setMode("market")');
  if(own) rows.filter(r=>r.held&&r.V.act==='AVOID'&&!A.sells.some(s=>s.t===r.t)).forEach(r=>add('warn',`${r.name} 會診偏空，不要加碼`,r.V.why,sr(r.t)));
  rows.filter(r=>r.held&&Math.abs(r.q.chgPct||0)>=5).forEach(r=>add('warn',`${r.name} ${r.q.date&&r.q.date!==twNow().date?fmtDate(r.q.date):'今天'} ${sgn(r.q.chgPct,1,'%')}`,(NEWS.get(r.t)||[])[0]?NEWS.get(r.t)[0].title:'看看發生什麼事',sr(r.t)));
  if(!own||!A.buys.some(b=>b.k==='satellite'&&b.amt)) pick.slice(0,own?1:3).forEach(r=>add('good',`${r.name} 會診偏多，可以研究`,`${r.V.why}。${stockPlan(r.r,r.t,r.V).steps[0]||''}`,sr(r.t)));
  if(!own) rows.filter(r=>r.V.act==='AVOID').slice(0,2).forEach(r=>add('warn',`${r.name} 會診偏空，先不要買`,r.V.why,sr(r.t)));
  // 等訊號：離月線不到 4%，站回去就轉強
  rows.filter(r=>!r.held&&r.V.act==='HOLD'&&r.q.ma20&&r.r.price<r.q.ma20&&r.q.ma20/r.r.price<1.04).sort((a,b)=>a.q.ma20/a.r.price-b.q.ma20/b.r.price).slice(0,own?1:3).forEach(r=>add('na',`等 ${r.name} 站回月線 ${px(r.q.ma20)}`,`現價 ${px(r.r.price)}，還差 ${((r.q.ma20/r.r.price-1)*100).toFixed(1)}%。在個股頁可以設到價提醒`,sr(r.t)));
  if(!own&&!c.gross) add('na','填入可投入的金額','資產配置會算出核心、海外、衛星、防禦各放多少','document.querySelector("#hmAlloc input").focus()');
  if(T&&T.score<40) add('good',`台股溫度 ${T.score}，偏冷`,T.level.advice,'setMode("market")');
  if(T&&T.score>=70) add('warn',`台股溫度 ${T.score}，偏熱`,T.level.advice,'setMode("market")');
  if(own&&!getNWData().some(s=>s.ym===nwYm()&&nwAssets(s)>0)) add('na','這個月的淨資產還沒記','大約一分鐘','setMode("networth")');
  const li=x=>`<li><button onclick='${x.go}'>${dot(x.tone)}<span><b>${esc(x.b)}</b><small>${esc(x.s)}</small></span></button></li>`;
  return `<h2 class="h">後續建議 <span class="src">依急迫程度排列</span></h2>${out.length?`<ul class="todo">${out.slice(0,7).map(li).join('')}</ul>`:`<p class="mt-2">${HM.loading||A.missing.length?'等資料到齊後給建議。':'現在沒有需要處理的事，維持計畫。'}</p>`}`;
}
function hmAlloc(c,A){
  const head=`<div class="flex items-center justify-between gap-3 flex-wrap mb-3"><h2 class="h">資產配置</h2>${riskSeg()}</div>`;
  if(!c.planning) return head+allocBars(A)+allocAfter(A)+hmIndustry(c);
  return `${head}<label class="row-in"><span>可投入的金額</span><input class="fld" type="number" min="0" step="10000" value="${c.gross||''}" placeholder="例如 500000" onchange="hmPlan(this.value)"></label>${allocBars(A,true)}`;
}
function hmIndustry(c){ if(pfMissing(c).length) return ''; const L=Object.entries(c.byInd).filter(([k])=>k!=='未分類').sort((a,b)=>b[1]-a[1]).slice(0,4); const unk=(c.byInd['未分類']||0)/c.gross*100; if(L.length<2&&!unk) return '';
  const lim=THRESHOLDS.SINGLE_SECTOR_MAX, ts=(c.tsmc.direct+c.tsmc.via)/c.gross*100;
  return `<h3 class="h mt-4 mb-1">產業分布 <span class="src">占總資產，單一產業上限 ${lim}%</span></h3>${L.map(([k,v])=>{ const p=v/c.gross*100, fund=isFundInd(k), over=!fund&&p>=lim; return `<div class="al in"><span>${esc(k==='ETF'&&c.tsmc.via?'ETF 其他成分':k)}</span><div class="al-b"><i style="width:${Math.min(100,p)}%;background:var(--mass-line)"></i>${fund?'':`<u style="left:${lim}%"></u>`}</div><b>${p.toFixed(0)}%</b><small class="${over?'c-bad':''}">${over?'超過上限':''}</small></div>`; }).join('')}${c.tsmc.via?`<p class="al-k">台積電等效 <b>${ts.toFixed(0)}%</b>：直接持有 ${(c.tsmc.direct/c.gross*100).toFixed(0)}%，加上 0050 裡的 ${(c.tsmc.via/c.gross*100).toFixed(0)}%（以 ${planGet().w0050}% 計，已算進半導體業）。</p>`:''}${unk?`<p class="al-k">另有 ${unk.toFixed(0)}% 還沒抓到產業資料，沒有列入。</p>`:''}`; }
function hmPlan(v){ uiSave({plan:Math.min(1e12,Math.max(0,Math.round(+v)||0))}); const a=document.activeElement; if(a&&a.blur) a.blur(); hmPaint(); }

// ─── 持股與觀察名單 ───────────────────────────────────────
function hmRows(c){
  return hmList().map(({t,name,held})=>{ const r=liteReal(t), V=buildView(r), q=pfPrices[t]||{}, h=held?c.rows.filter(x=>x.t===t).reduce((a,x)=>({value:(a.value||0)+(x.value||0)}),{}):null;
    return {t,name,held,r,V,q,pct:h&&c.gross&&!pfMissing(c).length?h.value/c.gross*100:null}; }).sort((a,b)=>(b.held-a.held)||(a.held?(b.pct||0)-(a.pct||0):0));
}
const VOTE={'1':['多','good'],'0':['中','warn'],'-1':['空','bad']};
const voteCell=v=>{ const [l,t]=VOTE[v.st]||['—','na']; return `<i class="vt t-${t}" title="${v.label}：${v.st==null?'沒有資料':ST[v.st][0]}">${l}</i>`; };
function hmTable(c,rows){
  const held=rows.filter(r=>r.held), view=HM.view||(held.length?'held':'watch'), list=view==='held'?held:rows.filter(r=>watchGet().includes(r.t)), miss=list.filter(r=>r.q.price==null).length;
  const seg=held.length?`<div class="seg" role="group" aria-label="清單">${[['held','持股'],['watch','觀察名單']].map(([k,l])=>`<button class="${k===view?'on':''}" aria-pressed="${k===view}" onclick="HM.view='${k}';hmPaint()">${l}</button>`).join('')}</div>`:'';
  const row=r=>{ const n=nextStep(r.t,r.V,r.r), p=r.q.price, was=HM.last[r.t], fl=p!=null&&was!=null&&p!==was?(p>was?' fl-up':' fl-down'):'';
    return `<tr><td class="w-id"><button onclick="quickRun('${esc(r.t)}')"><b>${esc(r.name)}</b><small>${esc(r.t.replace(/\.TWO?$/,''))}</small></button></td>
      <td class="n w-px"><b class="px${fl}">${p==null?wait():px(p)}</b><small class="${upCls(r.q.chgPct)}">${p==null?'':sgn(r.q.chgPct,2,'%')}</small></td>
      <td class="w-sp">${r.q.closes&&r.q.closes.length>1?sparkSVG(r.q.closes,null,120,34):''}</td>
      <td class="w-vt">${r.V.votes.map(voteCell).join('')}</td><td class="w-ac"><b style="color:${actColor(r.V.act)}">${r.V.act?r.V.actz:isETF(r.t)?'ETF':r.r?'資料不足':wait()}</b></td>
      ${view==='held'?`<td class="n w-pc">${r.pct?r.pct.toFixed(1)+'%':'—'}</td>`:''}<td class="w-nx">${n[0]}${n[1]?`<small>${esc(n[1])}</small>`:''}</td>
      ${view==='watch'?`<td class="w-rm"><button onclick="watchToggle('${esc(r.t)}')" aria-label="把 ${esc(r.name)} 移出觀察名單">×</button></td>`:''}</tr>`; };
  return `<div class="flex items-center justify-between gap-3 flex-wrap mb-2"><h2 class="h">${held.length?'逐檔會診':'觀察名單'} <span class="src">點名稱看完整分析</span></h2>${seg}</div>
    ${list.length?`<table class="tbl hm-t"><thead><tr><th>標的</th><th class="n">現價</th><th class="w-sp">近 60 日</th><th class="w-vt"><i>基本</i><i>估值</i><i>籌碼</i><i>技術</i></th><th>結論</th>${view==='held'?'<th class="n">占比</th>':''}<th class="nx">下一步</th>${view==='watch'?'<th></th>':''}</tr></thead><tbody>${list.map(row).join('')}</tbody></table>`:'<p class="c-mute">觀察名單是空的。從上方搜尋一檔股票，在個股頁按「加入觀察」。</p>'}
    ${miss&&!HM.loading?`<p class="src c-warn mt-2" style="white-space:normal">有 ${miss} 檔沒抓到報價，多半是 FinMind 每小時的免費額度用完。<button class="link" onclick="hmLoad();hmPaint()">再試一次</button></p>`:''}`;
}
function hmNews(c){
  const all=newsPick(hmList(),8);
  return `<h2 class="h">最新消息 <span class="src">${heldList().length?'持股':'觀察名單'}近三天</span></h2>${all.length?`<ul class="news n2">${all.map(newsItem).join('')}</ul>`:`<p class="c-mute mt-2">${HM.loading?'讀取中':'近三天沒有相關新聞。'}</p>`}`;
}
