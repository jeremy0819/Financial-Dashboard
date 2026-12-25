// ─── portfolio.js ────────────────────────────────────────
// 個人資產：持股、核心-衛星雙軌制紀律、收支、沉沒基金、決策紀錄；另含台股溫度計
// 依賴：core.js、analysis.js（fmGet, adjSplit, sma）
// ─────────────────────────────────────────────────────────

// ─── 報價層：每檔一次請求就拿到 現價 / 今日漲跌 / 月線 / 近 60 日走勢 ───
// 存在本機並重複使用 30 分鐘，節省 FinMind 免費額度（每小時 300 次）
const QUOTE_KEY='kaku_quote_v1', QUOTE_TTL=30*60*1000;
let pfFx=null, pfLoading=false;   // pfFx = 1 美元換多少台幣
const isTWt=t=>/\.TWO?$/.test(t);
function quoteLoad(){ const q=lsGet(QUOTE_KEY,{}); Object.keys(q).forEach(k=>{ const v=q[k]; if(k==='_fx'){ if(+v>0) pfFx=+v; } else if(v&&typeof v==='object'&&+v.price>0&&!pfPrices[k]) pfPrices[k]=v; }); }
function quoteSave(){ try{ const keep=new Set([...PF.holdings.map(h=>h.ticker),...HM_DEMO.map(h=>h.t)]), o={_fx:pfFx}; Object.keys(pfPrices).forEach(k=>{ if(keep.has(k)&&pfPrices[k].price!=null) o[k]=pfPrices[k]; }); localStorage.setItem(QUOTE_KEY,JSON.stringify(o)); }catch(e){} }
async function pfQuote(t,force){
  const had=pfPrices[t]; if(!force&&had&&had.price!=null&&Date.now()-(had.at||0)<QUOTE_TTL) return had;
  const tw=isTWt(t), id=t.replace(/\.TWO?$/,''), k=tw?'close':'Close';
  const needInfo=tw&&!(had&&had.industry)&&PF.holdings.some(h=>h.ticker===t);   // 產業只有自己的持股才用得到，示範組合不多打一次
  const [px,info]=await Promise.all([fmGet(tw?'TaiwanStockPrice':'USStockPrice',id,daysAgo(130)), needInfo?fmGet('TaiwanStockInfo',id,daysAgo(30)):[]]);
  const s=px.filter(p=>Number(p[k])>0).sort((a,b)=>a.date<b.date?-1:1);
  if(!s.length) return had||null;
  const {c}=adjSplit(s.map(p=>Number(p[k])),tw), n=c.length, m=sma(c,20), last=c[n-1], prev=n>1?c[n-2]:null, ma20=m[n-1], i0=info.find(x=>x.type!=='emerging')||info[0];
  return pfPrices[t]={ price:last, date:s[n-1].date, chg:prev?last-prev:null, chgPct:prev?(last/prev-1)*100:null, ma20, maDist:ma20?(last/ma20-1)*100:null,
    closes:c.slice(-60), mas:m.slice(-60), industry:i0?i0.industry_category:(had&&had.industry)||(tw?null:'美股'), name:i0?i0.stock_name:(had&&had.name)||(tw?null:QNAME[t]||t), at:Date.now() };
}
async function fxLoad(){ const d=await fetchMktData(); const v=d&&d.fx&&d.fx.rates&&+d.fx.rates.TWD; if(v>0){ pfFx=v; } }
// 更新整個組合；一次 4 檔，避免觸發 FinMind 限流
async function pfRefresh(tickers,force){
  const list=[...new Set(tickers)].filter(Boolean);
  if(list.some(t=>!isTWt(t))) await fxLoad();
  for(let i=0;i<list.length;i+=4) await Promise.all(list.slice(i,i+4).map(t=>pfQuote(t,force).catch(()=>null)));
  PF.holdings.forEach(h=>{ const q=pfPrices[h.ticker]; if(q&&!h.name&&q.name) h.name=q.name; });
  pfSave(); quoteSave();
}

// ─── 持股管理 ─────────────────────────────────────────────
function pfLoadTemplate(){ PF=JSON.parse(JSON.stringify(KAKU_TEMPLATE)); pfSave(); pfActiveTab='holdings'; setMode('portfolio'); toast('已載入範例清單，把股數改成你自己的即可'); }
function pfClear(){ if(!confirm('確定清空所有持股？只會清除這台裝置的資料。')) return; PF={holdings:[],cash:0}; pfSave(); renderPortfolio(); }
function pfEdit(i,f,v){ if(!PF.holdings[i]||!['ticker','name','track','shares','cost'].includes(f)) return;
  if(f==='track'&&!['core','satellite','defense'].includes(v)) return;
  PF.holdings[i][f]=(f==='shares'||f==='cost')?Math.max(0,Number(v)||0):(f==='ticker'?pfNorm(v):cleanDeep(String(v)).slice(0,40)); pfSave(); pfRecompute(); if(f==='ticker') pfFetchOne(PF.holdings[i].ticker); }
async function pfFetchOne(t){
  t=pfNorm(t); if(!t) return;
  await pfRefresh([t]);
  PF.holdings.forEach((h,i)=>{ const el=document.getElementById('pfn-'+i); if(el&&!el.value&&h.name) el.value=h.name; });
  pfRecompute();
}
function pfAdd(){ PF.holdings.push({ticker:'',name:'',track:'core',shares:0,cost:0}); pfSave(); renderPortfolio(); const a=document.querySelectorAll('.pf-t [data-f=ticker]'); if(a.length) a[a.length-1].focus(); }
function pfQuickAdd(t){ t=pfNorm(t); if(!t||PF.holdings.some(h=>h.ticker===t)) return; PF.holdings.push({ticker:t,name:symName(t)||(curData&&curData.co)||'',track:'satellite',shares:0,cost:0}); pfSave(); pfActiveTab='holdings'; setMode('portfolio'); toast('已加入，請填股數與成本'); }
function pfDel(i){ const h=PF.holdings[i]; if(!h||(h.shares>0&&!confirm(`刪除 ${h.name||h.ticker}？`))) return; PF.holdings.splice(i,1); pfSave(); renderPortfolio(); }
function pfSetCash(v){ PF.cash=Math.max(0,Number(v)||0); pfSave(); pfRecompute(); }

async function runPortfolio(){
  const btn=document.getElementById('pfRun'); if(btn){ btn.disabled=true; btn.textContent='更新中'; }
  const list=PF.holdings.map(h=>h.ticker).filter(Boolean), t0=Date.now();
  await pfRefresh(list,true);
  if(appMode==='portfolio') renderPortfolio();
  const ok=new Set(list.filter(t=>pfPrices[t]&&pfPrices[t].at>=t0)).size, all=new Set(list).size;
  if(all) toast(ok===all?'報價已更新':ok?`更新了 ${ok} 檔，另外 ${all-ok} 檔沿用上次的收盤價`:'這次沒抓到報價，請稍後再試',ok===all?'info':'warn');
  checkAlerts();
}

// 計算市值 / 損益 / 軌道占比 / 產業占比（美股一律換算成台幣；沒有匯率就不列入，不硬加）
function pfCompute(){
  let total=0; const rows=PF.holdings.map(h=>{
    const t=h.ticker, q=pfPrices[t]||{}, fx=isTWt(t)?1:pfFx, price=q.price!=null?q.price:null;
    const value=(price!=null&&h.shares&&fx)?price*h.shares*fx:null;
    const cost=(h.cost&&h.shares&&fx)?h.cost*h.shares*fx:null;
    const pl=(value!=null&&cost!=null)?value-cost:null, plPct=(pl!=null&&cost)?pl/cost*100:null;
    if(value!=null) total+=value;
    return {...h,t,price,value,cost,pl,plPct,chg:q.chg??null,chgPct:q.chgPct??null,dayPL:value!=null&&q.chg!=null?q.chg*h.shares*fx:null,ma20:q.ma20??null,maDist:q.maDist??null,date:q.date||null,industry:q.industry||null};
  });
  const cash=Number(PF.cash)||0, gross=total+cash, byTrack={core:0,satellite:0,defense:cash}, byInd={};
  rows.forEach(r=>{ if(r.value!=null){ byTrack[r.track]=(byTrack[r.track]||0)+r.value; const k=r.industry||'未分類'; byInd[k]=(byInd[k]||0)+r.value; } });
  const sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0), pl=sum('pl'), costBase=rows.reduce((s,r)=>s+(r.pl!=null?r.cost:0),0);
  return {rows,total,cash,gross,byTrack,byInd,pl,plPct:costBase?pl/costBase*100:null,dayPL:sum('dayPL'),dayPct:total?sum('dayPL')/(total-sum('dayPL'))*100:null};
}

// 雙軌制紀律檢核（八條）
function pfRules(c){
  const g=c.gross||1;
  const corePct=(c.byTrack.core||0)/g*100, satPct=(c.byTrack.satellite||0)/g*100, defPct=(c.byTrack.defense||0)/g*100;
  const valued=c.rows.filter(r=>r.value!=null);
  const maxSingle=valued.length?Math.max(...valued.map(r=>r.value/g*100)):0;
  const indVals=Object.values(c.byInd), maxInd=indVals.length?Math.max(...indVals)/g*100:0;
  const satVals=c.rows.filter(r=>r.track==='satellite'&&r.value!=null).map(r=>r.value/g*100), maxSat=satVals.length?Math.max(...satVals):0;
  const satBreached=c.rows.some(r=>r.track==='satellite'&&r.shares>0&&stopLossLight(r.maDist).signal==='red');
  return [
    {label:'核心倉 70–80%', pass:corePct>=70&&corePct<=80, txt:corePct.toFixed(1)+'%'},
    {label:'衛星倉 20–30%', pass:satPct>=20&&satPct<=30, txt:satPct.toFixed(1)+'%'},
    {label:'防禦現金 15% 以上', pass:defPct>=15, txt:defPct.toFixed(1)+'%'},
    {label:'單一個股低於 15%', pass:maxSingle<15, txt:'最大 '+maxSingle.toFixed(1)+'%'},
    {label:'單一產業低於 35%', pass:maxInd<35, txt:'最大 '+maxInd.toFixed(1)+'%'},
    {label:'衛星單檔低於 5%', pass:maxSat<5, txt:'最大 '+maxSat.toFixed(1)+'%'},
    {label:'衛星總和低於 30%', pass:satPct<30, txt:satPct.toFixed(1)+'%'},
    {label:'衛星倉沒有跌破月線', pass:!satBreached, txt:satBreached?'有破線':'無'}
  ];
}


// ─── 損益分布：離成本越遠棒越長，紅賺綠賠 ─────────────────
function pfRiskHeatmap(c,g){
  const list=c.rows.filter(r=>r.value!=null&&r.plPct!=null).sort((a,b)=>a.plPct-b.plPct); if(!list.length) return '';
  const max=Math.max(10,...list.map(r=>Math.abs(r.plPct))), near=list.filter(r=>Math.abs(r.plPct)<3);
  return card(H('每檔離成本多遠',srcBadge('data'))+list.map(r=>{ const w=Math.abs(r.plPct)/max*50;
    return `<div class="grid items-center gap-3 py-1" style="grid-template-columns:84px 1fr 64px 48px"><span class="truncate">${esc(r.name||r.ticker)}</span><div style="position:relative;height:12px;background:linear-gradient(90deg,transparent calc(50% - .5px),var(--ink-3) calc(50% - .5px),var(--ink-3) calc(50% + .5px),transparent calc(50% + .5px))"><i style="position:absolute;top:0;height:12px;width:${w}%;background:var(--${r.plPct>=0?'up':'down'});${r.plPct>=0?'left:50%':'right:50%'}"></i></div><b class="text-right ${upCls(r.plPct)}">${sgn(r.plPct,1,'%')}</b><span class="text-right text-xs c-mute">${(r.value/g*100).toFixed(1)}%</span></div>`; }).join('')+(near.length?`<p class="text-xs c-mute mt-2">${near.map(r=>esc(r.name||r.ticker)).join('、')} 在成本 3% 以內。</p>`:''));
}

let pfActiveTab='holdings';
const PF_TABS=['holdings','health','cash','decisions'];
const PF_TAB_ALIAS={inst:'health',stoploss:'health',monthly:'cash',sinking:'cash',mkttemp:'holdings'};
function pfSwitchTab(tab){ tab=PF_TAB_ALIAS[tab]||tab; pfActiveTab=PF_TABS.includes(tab)?tab:'holdings'; setMode('portfolio'); }

function renderPortfolio(){
  const el=document.getElementById('portfolio'); if(!el) return;
  const has=PF.holdings.length>0, tab=PF_TABS.includes(pfActiveTab)?pfActiveTab:'holdings';
  const empty=`<div class="welcome"><h1>還沒有持股</h1><p class="c-flat" style="margin:0 0 20px">填入代號、股數與成本，就能看到配置模型、紀律檢核與停損提醒。資料只存在這台裝置，不會上傳。</p>
    <div class="flex gap-2"><button class="btn pri" onclick="pfAdd()">新增第一檔</button><button class="btn" onclick="pfLoadTemplate()">載入範例清單</button></div></div>`;
  let html='';
  if(tab==='holdings') html=has?pfHoldingsHTML():empty;
  else if(tab==='health'){ const c=pfCompute(), g=c.gross||1;
    html=!has?empty:renderInstitutional()+`<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">${renderSatStopLoss(c)}${pfRiskHeatmap(c,g)}</div>`
      +(isAIReady()?card(H('AI 配置健診',srcBadge('ai'))+`<p class="text-xs c-mute mb-2">只送名稱、比重、損益百分比與總市值，不含股數與成本，送出前會再確認。</p><button onclick="pfAI()" class="btn">請 AI 看看</button><div id="pfAiBox" class="mt-2"></div>`,'mt-4'):''); }
  else if(tab==='cash') html=renderMonthlyPL()+`<div class="mt-6">${renderSinkingFund()}</div>`;
  else html=renderDecisionLog();
  el.innerHTML=`<div class="fade-in">${html}<p class="foot">個人紀律輔助工具，僅供參考，非投資建議</p></div>`;
  // 有報價過期就在背景更新（不擋畫面）
  const stale=PF.holdings.filter(h=>h.ticker&&!(pfPrices[h.ticker]&&Date.now()-(pfPrices[h.ticker].at||0)<QUOTE_TTL)).map(h=>h.ticker);
  if((tab==='holdings'||tab==='health')&&stale.length&&!pfLoading){ pfLoading=true; pfRefresh(stale).then(()=>{ pfRecompute(); checkAlerts(); }).finally(()=>setTimeout(()=>{ pfLoading=false; },60000)); }
}
function pfHoldingsHTML(){
  const c=pfCompute(), g=c.gross||1, opt=sel=>Object.keys(TRACKS).map(k=>`<option value="${k}" ${k===sel?'selected':''}>${TRACKS[k].label}</option>`).join('');
  const row=(r,i)=>`<tr>
    <td class="c-id"><input data-f="ticker" value="${esc(r.ticker)}" onchange="pfEdit(${i},'ticker',this.value);this.value=(PF.holdings[${i}]||{}).ticker||this.value" placeholder="代號" aria-label="代號"><input id="pfn-${i}" value="${esc(r.name)}" onchange="pfEdit(${i},'name',this.value)" placeholder="名稱" aria-label="名稱"></td>
    <td class="c-in"><label>股數</label><input type="number" min="0" value="${r.shares||''}" placeholder="0" onchange="pfEdit(${i},'shares',this.value)" aria-label="股數"></td>
    <td class="c-in"><label>每股成本</label><input type="number" min="0" step="0.01" value="${PF.holdings[i].cost||''}" placeholder="可留空" onchange="pfEdit(${i},'cost',this.value)" aria-label="每股成本"></td>
    <td class="c-in"><label>軌道</label><select onchange="pfEdit(${i},'track',this.value)" aria-label="軌道">${opt(r.track)}</select></td>
    <td class="n c-px" id="pfc-price-${i}">${pfPxStr(r)}</td><td class="n c-val" id="pfc-val-${i}">${r.value!=null?Math.round(r.value).toLocaleString():'—'}</td>
    <td class="n c-wt" id="pfc-wt-${i}">${r.value!=null?(r.value/g*100).toFixed(1)+'%':'—'}</td><td class="n c-pl ${upCls(r.pl)}" id="pfc-pl-${i}">${pfPLstr(r)}</td>
    <td class="c-del"><button onclick="pfDel(${i})" aria-label="刪除 ${esc(r.name||r.ticker)}">×</button></td></tr>`;
  return `<div id="pfSummary">${pfSummaryHTML(c)}</div>
    <div class="flex items-center justify-between gap-3 flex-wrap mt-6 mb-2"><h2 class="h">持股明細 <span class="src" id="pfDate">${pfDateStr(c)}</span></h2><div class="flex gap-2"><button class="btn" onclick="pfAdd()">新增</button><button class="btn pri" id="pfRun" onclick="runPortfolio()">更新報價</button></div></div>
    <div class="sheet" style="padding:0"><table class="pf-t"><thead><tr><th>標的</th><th class="n">股數</th><th class="n">每股成本</th><th>軌道</th><th class="n">現價</th><th class="n">市值</th><th class="n">占比</th><th class="n">損益</th><th></th></tr></thead><tbody>${c.rows.map(row).join('')}</tbody></table>
      <div class="flex justify-between items-center gap-3 px-4 py-3 border-t border-slate-200 flex-wrap"><label class="flex items-center gap-2">防禦現金 <input type="number" min="0" class="fld" style="width:130px" value="${PF.cash||''}" placeholder="0" onchange="pfSetCash(this.value)"></label><button class="link c-mute" onclick="pfClear()">清空全部</button></div></div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">
      ${card(H('紀律檢核',srcBadge('framework'))+`<div id="pfRulesBox">${pfRulesHTML(c)}</div>`)}
      <div class="space-y-4">${card(H('可以怎麼調整',srcBadge('framework'))+`<div id="pfAdviceBox">${pfAdviceHTML(c)}</div>`)}${card(renderAlerts())}</div></div>`;
}
function pfDateStr(c){ const d=c.rows.map(r=>r.date).filter(Boolean).sort().pop(); return d?esc(d)+' 收盤':PF.holdings.some(h=>h.shares>0)?'報價讀取中':'填入股數後開始計算'; }
function pfPxStr(r){ return r.price!=null?`${r.price.toLocaleString()}<small class="${upCls(r.chgPct)}">${sgn(r.chgPct,2,'%')}</small>`:'—'; }
function pfPLstr(r){ return r.pl!=null?`${sgn(r.pl,0)}<small>${sgn(r.plPct,1,'%')}</small>`:'—'; }

// ── 計算區塊 HTML（供 render 與就地更新共用）──
function pfSummaryHTML(c){
  const g=c.gross||1, priced=c.rows.some(r=>r.value!=null), st=(l,v,s,cls)=>`<div><span>${l}</span><b class="${cls||''}">${v}</b>${s?`<span>${s}</span>`:''}</div>`;
  const bar=k=>{ const T=TRACKS[k], p=(c.byTrack[k]||0)/g*100, ok=k==='defense'?p>=T.min:p>=T.min&&p<=T.max;
    return `<div class="track"><span>${T.label}</span><div class="track-b"><i class="band" style="left:${T.min}%;width:${T.max-T.min}%"></i><i class="fill" style="width:${Math.min(100,p)}%;background:${T.color}"></i></div><b>${p.toFixed(1)}%</b><small class="${ok?'c-mute':'c-warn'}">目標 ${k==='defense'?T.min+'% 以上':T.min+'–'+T.max+'%'}</small></div>`; };
  return `<div class="stats" style="margin:0;border-top:0">${st('總市值，含現金',Math.round(c.gross).toLocaleString())}${st('今日損益',priced?sgn(c.dayPL,0):'—',priced?sgn(c.dayPct,2,'%'):'',upCls(c.dayPL))}${st('總損益',priced&&c.plPct!=null?sgn(c.pl,0):'—',c.plPct!=null?sgn(c.plPct,1,'%'):'',upCls(c.pl))}${st('紀律檢核',c.gross?pfRules(c).filter(r=>r.pass).length+' / 8 項通過':'—')}</div>
    <div class="tracks">${bar('core')+bar('satellite')+bar('defense')}</div>`;
}
function pfRulesHTML(c){
  if(!c.gross) return NO('填入股數後開始檢核。');
  return `<table class="w-full"><tbody>${pfRules(c).map(r=>`<tr class="border-b border-slate-100 last:border-0"><td class="py-2">${dot(r.pass?'good':'bad')}<span class="ml-2">${r.label}</span></td><td class="py-2 text-right font-semibold ${r.pass?'':'c-bad'}">${r.txt}</td></tr>`).join('')}</tbody></table>`;
}
// 規則式（免金鑰）配置健診：依七條紀律與配置缺口產生具體建議
function pfAdvice(c){
  const g=c.gross||1, rules=pfRules(c);
  const core=(c.byTrack.core||0)/g*100, sat=(c.byTrack.satellite||0)/g*100, def=(c.byTrack.defense||0)/g*100;
  const valued=c.rows.filter(r=>r.value!=null), tips=[];
  if(!valued.length && !(Number(PF.cash)>0)) return {passCount:0,total:rules.length,tips:['填入股數後會自動抓報價，並算出配置與紀律檢核。']};
  if(core>80) tips.push(`核心倉 ${core.toFixed(1)}% 偏高（目標 70–80%）：可減碼最重的核心股，或增配衛星/防禦平衡。`);
  else if(valued.some(r=>r.track==='core')&&core<70) tips.push(`核心倉 ${core.toFixed(1)}% 偏低（目標 70–80%）：逢回可加碼核心價值股。`);
  if(sat>30) tips.push(`衛星倉 ${sat.toFixed(1)}% 超過 30% 上限：動能曝險過大，嚴設停損、分批降低。`);
  else if(sat<20&&valued.some(r=>r.track==='satellite')) tips.push(`衛星倉 ${sat.toFixed(1)}% 低於 20%：動能參與偏少，趨勢確認時可小量布局。`);
  if(def<15) tips.push(`防禦現金 ${def.toFixed(1)}% 低於 15%：緩衝不足，建議提高現金以備修正加碼。`);
  valued.filter(r=>r.value/g*100>=15).forEach(r=>tips.push(`${esc(r.name||r.ticker)} 占 ${(r.value/g*100).toFixed(1)}%，超過單一個股 15% 上限：集中度偏高。`));
  Object.entries(c.byInd).forEach(([k,v])=>{ const p=v/g*100; if(p>=35) tips.push(`產業「${k}」合計 ${p.toFixed(1)}%，超過 35% 上限：產業集中風險偏高。`); });
  c.rows.filter(r=>r.track==='satellite'&&r.value!=null&&r.value/g*100>=5).forEach(r=>tips.push(`衛星股 ${esc(r.name||r.ticker)} 占 ${(r.value/g*100).toFixed(1)}%，超過衛星單檔 5% 上限。`));
  return {passCount:rules.filter(r=>r.pass).length, total:rules.length, tips};
}
function pfAdviceHTML(c){
  const a=pfAdvice(c), g=c.gross||1, money=[], b=c.byTrack, nt=v=>'NT$'+Math.round(v).toLocaleString();
  if(c.total){
    if(b.core/g<.7) money.push(`核心倉要回到 70%，還差 ${nt(.7*g-b.core)}`); else if(b.core/g>.8) money.push(`核心倉要降到 80%，約減 ${nt(b.core-.8*g)}`);
    if(b.satellite/g>.3) money.push(`衛星倉要降到 30%，約減 ${nt(b.satellite-.3*g)}`);
    if(b.defense/g<.15) money.push(`現金要回到 15%，還差 ${nt(.15*g-b.defense)}`);
  }
  if(!a.tips.length) return '<p>配置都在紀律範圍內，維持即可。</p>';
  return `<ul class="space-y-2">${a.tips.map(t=>`<li>${t}</li>`).join('')}</ul>${money.length?`<p class="mt-3 pt-3 border-t border-slate-200 font-semibold">${money.join('；')}。</p>`:''}`;
}

// 只就地更新計算結果（不重建輸入框，不失焦）
function pfRecompute(){
  if(appMode==='home'){ hmUpdate(); return; }
  if(appMode!=='portfolio') return;
  if(!PF.holdings.length||pfActiveTab!=='holdings'||!document.getElementById('pfSummary')){ if(!document.getElementById('portfolio').contains(document.activeElement)||!PF.holdings.length) renderPortfolio(); return; }
  const c=pfCompute(), g=c.gross||1, set=(id,h)=>{ const e=document.getElementById(id); if(e) e.innerHTML=h; };
  c.rows.forEach((r,i)=>{ set('pfc-price-'+i,pfPxStr(r)); set('pfc-val-'+i,r.value!=null?Math.round(r.value).toLocaleString():'—'); set('pfc-wt-'+i,r.value!=null?(r.value/g*100).toFixed(1)+'%':'—');
    const pl=document.getElementById('pfc-pl-'+i); if(pl){ pl.className='n c-pl '+upCls(r.pl); pl.innerHTML=pfPLstr(r); } });
  set('pfSummary',pfSummaryHTML(c)); set('pfRulesBox',pfRulesHTML(c)); set('pfAdviceBox',pfAdviceHTML(c)); set('pfDate',pfDateStr(c));
}

// AI 配置健診
async function pfAI(){
  const box=document.getElementById('pfAiBox'); if(!box) return;
  if(!isAIReady()){ box.innerHTML='<p class="text-xs text-amber-600">AI 尚未啟用，設定方式見 worker/DEPLOY.md</p>'; return; }
  if(!confirm('AI 健診會把「持股名稱、比重、損益%、總市值」送到 Anthropic 分析（不含股數/成本明細）。確定送出？')) return;
  const c=pfCompute(), g=c.gross||1;
  box.innerHTML='<p class="text-xs text-slate-400">Claude 正在分析</p>';
  const lines=c.rows.filter(r=>r.value!=null).map(r=>`${r.name||r.ticker}(${TRACKS[r.track].label}/${r.industry||'未分類'}) ${(r.value/g*100).toFixed(1)}% 損益${r.plPct!=null?(r.plPct>0?'+':'')+r.plPct.toFixed(1)+'%':'NA'}`).join('；');
  const summ=`總市值${Math.round(c.gross).toLocaleString()}；核心${((c.byTrack.core||0)/g*100).toFixed(0)}% 衛星${((c.byTrack.satellite||0)/g*100).toFixed(0)}% 防禦${((c.byTrack.defense||0)/g*100).toFixed(0)}%。持股：${lines||'（尚未更新報價）'}`;
  try{
    const txt=await callClaude('你是價值投資與資產配置顧問，依「核心-衛星雙軌制」（核心70-80%價值長抱、衛星20-30%動能停損、防禦現金>15%；單一個股<15%、單一產業<35%、衛星單檔<5%）健診投資組合。用繁體中文、條列、具體可執行，聚焦配置失衡、集中風險與衛星紀律，不要客套與免責聲明。',
      '請健診以下投資組合：'+summ, 4000);
    box.innerHTML=`<div class="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">${esc(txt)}</div>`;
  }catch(e){ box.innerHTML=`<p class="text-xs text-red-500">AI 健診失敗：${esc(e.message)}</p>`; }
}

// ─── 衛星停損監控（月線資料隨報價一起取得）──────────────
function stopLossLight(dist){
  if(dist==null) return {label:'沒有資料',signal:'na'};
  if(dist>3) return {label:'安全',signal:'green'};
  if(dist>-3) return {label:'接近月線',signal:'yellow'};
  return {label:'已跌破月線',signal:'red'};
}
function renderSatStopLoss(c){
  const sats=c.rows.filter(r=>r.track==='satellite');
  const tone={green:'good',yellow:'warn',red:'bad',na:'na'};
  return card(H('衛星倉月線停損',srcBadge('data',(sats[0]||{}).date))+(sats.length?`<table class="w-full"><tbody>${sats.map(r=>{ const s=stopLossLight(r.maDist);
    return `<tr class="border-b border-slate-100 last:border-0"><td class="py-2">${dot(tone[s.signal])}<span class="ml-2">${esc(r.name||r.ticker)}</span></td><td class="py-2 text-xs c-mute">${r.price!=null?r.price.toLocaleString()+' / 月線 '+(r.ma20?r.ma20.toLocaleString(undefined,{maximumFractionDigits:1}):'—'):''}</td><td class="py-2 text-right ${upCls(r.maDist)}">${sgn(r.maDist,1,'%')}</td><td class="py-2 pl-3 text-right ${s.signal==='red'?'c-bad font-semibold':''}">${s.label}</td></tr>`; }).join('')}</tbody></table><p class="text-xs c-mute mt-2">低於月線超過 3% 視為跌破，依衛星倉紀律分批出場。</p>`:NO('沒有衛星倉持股。')));
}

// ─── 台股溫度計：分數越高越熱 ─────────────────────────────
let mktTempData=null;
async function fetchMarketIndicators(){
  const [tx,per,mg,inst]=await Promise.all([ fmGet('TaiwanStockPrice','TAIEX',daysAgo(130),{silent:true}), fmGet('TaiwanStockPER','2330',daysAgo(400),{silent:true}),
    fmGet('TaiwanStockTotalMarginPurchaseShortSale','',daysAgo(45),{silent:true}), fmGet('TaiwanStockTotalInstitutionalInvestors','',daysAgo(12),{silent:true}) ]);
  const by=a=>a.slice().sort((x,y)=>x.date<y.date?-1:1), out={};
  const p=by(tx).filter(x=>+x.close>0), n=p.length;
  if(n>1){ out.taiex=+p[n-1].close; out.date=p[n-1].date; out.taiexChg=out.taiex-p[n-2].close; out.taiexPct=out.taiexChg/p[n-2].close*100;
    if(n>=60){ const m=p.slice(-60).reduce((s,x)=>s+ +x.close,0)/60; out.deviation=(out.taiex/m-1)*100; } }
  const pe=by(per).map(x=>+x.PER).filter(v=>v>0); if(pe.length>60) out.pePctile=pe.filter(v=>v<pe[pe.length-1]).length/pe.length*100;
  const mm=by(mg).filter(x=>x.name==='MarginPurchaseMoney'); if(mm.length>20) out.marginChg20=(mm[mm.length-1].TodayBalance/mm[mm.length-21].TodayBalance-1)*100;
  const tot=by(inst).filter(x=>x.name==='total'), f=by(inst).filter(x=>x.name==='Foreign_Investor'), net=x=>(x.buy-x.sell)/1e8;
  if(tot.length){ out.instNet=net(tot[tot.length-1]); out.instDate=tot[tot.length-1].date; out.instNet5=tot.slice(-5).reduce((s,x)=>s+net(x),0); if(f.length) out.foreignNet=net(f[f.length-1]); }
  if(!Object.keys(out).length) throw new Error('FinMind 沒有回應，可能是免費額度用完');
  return mktTempData=out;
}
function calcMktTemp(ind){
  const F=[], add=(label,v,txt,steps)=>{ if(v==null) return; const s=steps.find(([lim])=>v>=lim)[1]; F.push({label,val:txt,s,tone:s>=10?'hot':s<=-10?'cold':'mid'}); };
  add('加權指數離季線',ind.deviation,sgn(ind.deviation,1,'%'),[[10,20],[5,10],[-5,0],[-10,-10],[-1e9,-20]]);
  add('台積電本益比，近一年位置',ind.pePctile,'第 '+Math.round(ind.pePctile)+' 百分位',[[80,20],[60,10],[40,0],[20,-10],[-1e9,-20]]);
  add('融資餘額 20 日變化',ind.marginChg20,sgn(ind.marginChg20,1,'%'),[[15,15],[5,8],[-5,0],[-10,-8],[-1e9,-15]]);
  if(!F.length) return null;
  const score=Math.max(0,Math.min(100,50+F.reduce((s,f)=>s+f.s,0)));
  const level=score<40?{label:'偏冷',v:'accent',advice:'評價與槓桿都在低檔，可以按計畫分批投入核心倉。'}:score<70?{label:'中性',v:'warn',advice:'維持目標配置，衛星倉照紀律停損。'}:{label:'偏熱',v:'bad',advice:'評價或槓桿偏高，留足現金，衛星倉停損收緊。'};
  return {score,level,factors:F};
}

// ─── 收支：月度損益 ──────────────────────────────────────
const PL_KEY='kaku_monthly_pl_v1';
function getPLData(){ return lsGet(PL_KEY,{}); }
function savePLData(d){ try{ localStorage.setItem(PL_KEY,JSON.stringify(d)); }catch(e){} }
const numField=(id,label,val,on,ph='0')=>`<label class="row-in"><span>${label}</span><input class="fld" type="number" id="${id}" value="${val||''}" placeholder="${ph}" onchange="${on}"></label>`;
function plSumHTML(m){
  const v=k=>Number(m[k])||0, inc=v('salary')+v('bonus')+v('divIncome'), exp=v('fixedExp')+v('varExp'), op=inc-exp, net=op+v('unrealized'), nt=x=>(x<0?'−':'')+Math.abs(Math.round(x)).toLocaleString();
  const row=(l,x,c='')=>`<div class="flex justify-between py-2 border-b border-slate-100"><span class="c-flat">${l}</span><b class="${c}">${nt(x)}</b></div>`;
  return row('收入',inc)+row('支出',-exp)+row('結餘',op,op<0?'c-bad':'')+row('投資未實現損益',v('unrealized'),upCls(v('unrealized')))+`<div class="flex justify-between items-baseline pt-3"><span>本月淨變化</span><b style="font-size:26px" class="${net<0?'c-bad':''}">${nt(net)}</b></div>`+(inc>0?`<p class="text-xs c-mute">儲蓄率 ${(op/inc*100).toFixed(0)}%</p>`:'');
}
function renderMonthlyPL(){
  const now=new Date(), ym=`${now.getFullYear()}-${pad(now.getMonth()+1)}`, m=getPLData()[ym]||{}, f=(k,l,ph)=>numField('pl_'+k,l,m[k],`savePLField('${ym}','${k}',this.value)`,ph);
  return `<h2 class="h mb-3">${ym} 收支 <span class="src">每月更新一次，只存本機</span></h2><div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
    ${card(`<p class="src mb-1">收入</p>${f('salary','薪資')+f('bonus','獎金')+f('divIncome','股息')}<p class="src mb-1 mt-4">支出</p>${f('fixedExp','固定支出','定投、保費')+f('varExp','變動支出','生活費')}<p class="src mb-1 mt-4">投資</p>${f('unrealized','未實現損益','可為負數')}`)}
    ${card(`<div id="plSum">${plSumHTML(m)}</div>`)}</div>`;
}
function savePLField(ym,field,val){
  if(!/^\d{4}-\d{2}$/.test(ym)||!['salary','bonus','divIncome','fixedExp','varExp','unrealized'].includes(field)) return;
  const data=getPLData(); data[ym]={...(data[ym]||{}),[field]:Number(val)||0}; savePLData(data);
  const el=document.getElementById('plSum'); if(el) el.innerHTML=plSumHTML(data[ym]);
}

// ─── 沉沒基金 ────────────────────────────────────────────
const SF_KEY='kaku_sinking_fund_v1';
const SF_DEFAULTS=[
  {name:'保費',annual:36276},
  {name:'紅包',annual:14000},
  {name:'旅遊',annual:12000}
];
function getSFData(){ return lsGet(SF_KEY,[]).filter(x=>x&&typeof x==='object'); }
function saveSFData(d){ try{ localStorage.setItem(SF_KEY,JSON.stringify(d)); }catch(e){} }
function sfProgress(it){ const now=new Date(), target=Math.round(it.annual*(now.getMonth()+now.getDate()/30)/12), bal=Number(it.balance)||0; return {target,bal,ok:bal>=target,pct:target?Math.min(100,bal/target*100):0}; }
function sfBarHTML(it){ const p=sfProgress(it); return `<div style="height:8px;background:var(--line-2);margin:8px 0 6px"><i style="display:block;height:8px;width:${p.pct}%;background:var(--${p.ok?'good':'warn'})"></i></div><p class="text-xs c-flat">到今天應存 ${p.target.toLocaleString()}，${p.ok?'已達標':'還差 '+(p.target-p.bal).toLocaleString()}</p>`; }
function renderSinkingFund(){
  let items=getSFData(); if(!items.length){ items=SF_DEFAULTS.map(x=>({...x,balance:0})); saveSFData(items); }
  const year=items.reduce((s,i)=>s+(Number(i.annual)||0),0);
  return `<h2 class="h mb-3">沉沒基金 <span class="src">把一年一次的大額支出攤到每個月，每月存 ${Math.round(year/12).toLocaleString()}</span></h2>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">${items.map((it,i)=>card(`<div class="flex justify-between items-baseline"><b>${esc(it.name)}</b><span class="src">一年 ${Number(it.annual).toLocaleString()}</span></div><div id="sf-${i}">${sfBarHTML(it)}</div>${numField('sfv-'+i,'已存',it.balance,`sfUpdate(${i},this.value)`)}`)).join('')}</div>`;
}
function sfUpdate(i,val){ const items=getSFData(); if(!items[i]) return; items[i].balance=Number(val)||0; saveSFData(items); const el=document.getElementById('sf-'+i); if(el) el.innerHTML=sfBarHTML(items[i]); }

// ─── 決策紀錄 ────────────────────────────────────────────
const DL_KEY='kaku_decision_log_v1';
// v9.2 以前，非精選股的評分與建議是亂數產生的；用當時的固定理由字串辨識並排除，不列入統計
const DL_FAKE='資訊有限，建議深入研究後再行決策';
function getAllLogs(){ return lsGet(DL_KEY,[]).filter(l=>l&&typeof l==='object'&&typeof l.date==='string'&&typeof l.ticker==='string'); }
function getDecisionLogs(){ return getAllLogs().filter(l=>l.why!==DL_FAKE); }
function logDecision(ticker,d){
  const v=d.view; if(!v||!v.act||!d.real) return;
  const today=daysAgo(0), t=pfNorm(ticker), logs=getAllLogs(), i=logs.findIndex(l=>l.ticker===t&&l.date===today);
  const e={date:today,ticker:t,name:d.co||t,signal:v.act,signalZ:v.actz,price:d.real.price,priceStr:d.real.priceStr,score:v.score,why:v.why};
  if(i>=0) logs[i]=e; else logs.push(e);
  try{ localStorage.setItem(DL_KEY,JSON.stringify(logs.slice(-100))); }catch(x){}
}
let dlLatest={};
async function refreshDecisionPrices(){
  const btn=document.getElementById('dlRefreshBtn'); if(btn){ btn.disabled=true; btn.textContent='更新中'; }
  const list=[...new Set(getDecisionLogs().map(l=>l.ticker))];
  for(let i=0;i<list.length;i+=4) await Promise.all(list.slice(i,i+4).map(async t=>{ const q=await pfQuote(t).catch(()=>null); if(q) dlLatest[t]=q; }));
  if(appMode==='portfolio') renderPortfolio();
}
function dlClear(){ if(confirm('確定清除所有決策紀錄？')){ try{ localStorage.removeItem(DL_KEY); }catch(e){} renderPortfolio(); } }
function renderDecisionLog(){
  const all=getAllLogs(), logs=getDecisionLogs().sort((a,b)=>b.date.localeCompare(a.date)), hidden=all.length-logs.length;
  const note=hidden?`<p class="mb-3 c-warn">有 ${hidden} 筆 v9.2 以前的紀錄，評分是程式亂數產生的，已從列表與統計中排除。</p>`:'';
  if(!logs.length) return `<div class="welcome"><h1>還沒有決策紀錄</h1><p class="c-flat">每分析一檔股票，就會自動記下當天的收盤價與規則推算的傾向。過一陣子回來更新現價，就能看出這套規則準不準。</p>${note}</div>`;
  const ret=l=>{ const q=dlLatest[l.ticker]; return q&&l.price?(q.price/l.price-1)*100:null; }, avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
  const stat=(sig,l)=>{ const a=logs.filter(x=>x.signal===sig).map(ret).filter(v=>v!=null), m=avg(a); return `<div><span>${l}，之後平均</span><b class="${upCls(m)}">${m==null?'—':sgn(m,1,'%')}</b><span>${a.length?`${a.length} 筆，${a.filter(v=>v>0).length} 筆上漲`:'還沒有現價'}</span></div>`; };
  const zh={BUY:'偏多',HOLD:'中性',AVOID:'偏空'};
  return `<div class="flex items-center justify-between gap-3 flex-wrap mb-3"><h2 class="h">決策紀錄 <span class="src">最多保留 100 筆</span></h2><div class="flex gap-2"><button id="dlRefreshBtn" onclick="refreshDecisionPrices()" class="btn pri">更新現價</button><button onclick="dlClear()" class="btn">清空</button></div></div>${note}
    <div class="stats" style="grid-template-columns:repeat(3,1fr);margin:0 0 16px">${stat('BUY','偏多')}${stat('HOLD','中性')}${stat('AVOID','偏空')}</div>
    <div class="sheet overflow-x-auto" style="padding:4px 16px"><table class="tbl"><thead><tr><th>日期</th><th>標的</th><th>傾向</th><th class="n">當時</th><th class="n">現價</th><th class="n">變化</th></tr></thead><tbody>${logs.map(l=>{ const q=dlLatest[l.ticker], r=ret(l);
      return `<tr title="${esc(l.why)}"><td class="c-mute whitespace-nowrap">${esc(l.date)}</td><td><button class="link" style="text-decoration:none" onclick="quickRun('${esc(pfNorm(l.ticker))}')">${esc(l.name||l.ticker)}</button></td><td>${zh[l.signal]||esc(l.signal)}${l.score!=null?' <span class="c-mute">'+esc(l.score)+'</span>':''}</td><td class="n">${l.price?Number(l.price).toLocaleString():'—'}</td><td class="n">${q?q.price.toLocaleString():'—'}</td><td class="n ${upCls(r)}">${r==null?'—':sgn(r,1,'%')}</td></tr>`; }).join('')}</tbody></table></div>`;
}
