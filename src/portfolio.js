// ─── portfolio.js ────────────────────────────────────────
// 個人資產：持股、紀律檢核、收支、沉沒基金、決策紀錄；另含台股溫度計
// 依賴：core.js、analysis.js（fmGet, adjSplit, sma）
// ─────────────────────────────────────────────────────────

// ─── 報價層：每檔一次請求就拿到 現價 / 今日漲跌 / 月線 / 近 60 日走勢 ───
// 存在本機並重複使用 30 分鐘，節省 FinMind 免費額度（每小時 300 次）
const QUOTE_KEY='kaku_quote_v1', QUOTE_TTL=30*60*1000;
let pfFx=null, pfLoading=false;   // pfFx = 1 美元換多少台幣
const isTWt=t=>/\.TWO?$/.test(t);
function quoteLoad(){ const q=lsGet(QUOTE_KEY,{}); Object.keys(q).forEach(k=>{ const v=q[k]; if(k==='_fx'){ if(+v>0) pfFx=+v; } else if(v&&typeof v==='object'&&+v.price>0&&!pfPrices[k]) pfPrices[k]=v; }); }
function quoteSave(){ try{ const keep=new Set([...PF.holdings.map(h=>h.ticker),...watchGet()]), o={_fx:pfFx}; Object.keys(pfPrices).forEach(k=>{ if(keep.has(k)&&pfPrices[k].price!=null) o[k]=pfPrices[k]; }); localStorage.setItem(QUOTE_KEY,JSON.stringify(o)); }catch(e){} }
// 名稱與產業：先查已載入的全市場代號表，沒有才單獨問一次
async function pfInfo(t){
  const s=SYM.list&&SYM.list.find(x=>x[0]===t); if(s&&s[2]) return {name:s[1],industry:s[2]};
  const a=await fmGet('TaiwanStockInfo',t.replace(/\.TWO?$/,''),daysAgo(30),{silent:true}), i=a.find(x=>x.type!=='emerging')||a[0]; return i?{name:i.stock_name,industry:i.industry_category}:null;
}
async function pfQuote(t,force){
  const had=pfPrices[t];
  if(!force&&had&&had.price!=null&&had.dates&&Date.now()-(had.at||0)<QUOTE_TTL){   // 報價還新，但可能是加入持股前抓的，缺產業就補
    if(isTWt(t)&&!had.industry&&PF.holdings.some(h=>h.ticker===t)){ const i=await pfInfo(t); if(i&&pfPrices[t]){ pfPrices[t].industry=i.industry; pfPrices[t].name=pfPrices[t].name||i.name; } }
    return pfPrices[t];
  }
  const tw=isTWt(t), id=t.replace(/\.TWO?$/,''), k=tw?'close':'Close';
  const needInfo=tw&&!(had&&had.industry)&&PF.holdings.some(h=>h.ticker===t);   // 產業只有自己的持股才用得到，觀察名單不多打一次
  const [px,info]=await Promise.all([fmGet(tw?'TaiwanStockPrice':'USStockPrice',id,daysAgo(130)), needInfo?pfInfo(t):null]);
  const s=px.filter(p=>Number(p[k])>0).sort((a,b)=>a.date<b.date?-1:1);
  if(!s.length) return had||null;
  const {c}=adjSplit(s.map(p=>Number(p[k])),tw), n=c.length, m=sma(c,20), last=c[n-1], prev=n>1?c[n-2]:null, ma20=m[n-1];
  pfPrices[t]={ price:last, date:s[n-1].date, chg:prev?last-prev:null, chgPct:prev?(last/prev-1)*100:null, ma20, maDist:ma20?(last/ma20-1)*100:null,
    closes:c.slice(-60), mas:m.slice(-60), dates:s.slice(-60).map(p=>p.date),   // 日期只對應日收盤（dayCloses），盤中價另外接
     industry:info?info.industry:(had&&had.industry)||(tw?null:'美股'), name:info?info.name:(had&&had.name)||(tw?null:QNAME[t]||t), at:Date.now() };
  if(LIVE.q.has(t)) liveApply(t,LIVE.q.get(t));   // 日線更新後把盤中價接回去
  return pfPrices[t];
}
async function fxLoad(){ const d=await fetchMktData(); const v=d&&d.fx&&d.fx.rates&&+d.fx.rates.TWD; if(v>0){ pfFx=v; } }
// 更新整個組合；一次 4 檔，避免觸發 FinMind 限流
async function pfRefresh(tickers,force){
  const list=[...new Set(tickers)].filter(Boolean);
  if(list.some(t=>!isTWt(t))) await fxLoad();
  for(let i=0;i<list.length;i+=4) await Promise.all(list.slice(i,i+4).map(t=>pfQuote(t,force).catch(()=>null)));
  PF.holdings.forEach(h=>{ const q=pfPrices[h.ticker]; if(q&&!h.name&&q.name) h.name=q.name; if(h.cut&&q&&q.maDist>-3) delete h.cut; });
  pfSave(); quoteSave();
}

// 破月線的衛星倉減碼時記下日期，之後的建議才接得上（見 brokeState）
function pfMarkCut(h){ const q=pfPrices[h.ticker]; if(!h.cut&&h.track==='satellite'&&q&&stopLossLight(q.maDist).signal==='red') h.cut=twNow().date; }

// ─── 持股管理 ─────────────────────────────────────────────
function pfLoadTemplate(){ PF={...JSON.parse(JSON.stringify(KAKU_TEMPLATE)),v:2}; pfSave(); pfActiveTab='holdings'; setMode('portfolio'); toast('已載入範例清單，把股數改成你自己的即可'); }
function pfClear(){ if(!confirm('確定清空所有持股？只會清除這台裝置的資料。')) return; PF={holdings:[],cash:0,v:2}; ADV.before=ADV.undo=null; ADV.done=''; pfSave(); renderPortfolio(); }
function pfEdit(i,f,v){ if(!PF.holdings[i]||!['ticker','name','track','shares','cost'].includes(f)) return;
  if(f==='track'&&!Object.keys(TRACKS).includes(v)) return;
  advMark(); const old=PF.holdings[i].shares, was=PF.holdings[i].ticker; PF.holdings[i][f]=(f==='shares'||f==='cost')?Math.max(0,Number(v)||0):(f==='ticker'?pfNorm(v):cleanDeep(String(v)).slice(0,40)); const h=PF.holdings[i];
  if(f==='ticker'&&!was&&h.track==='core'&&trackFor(h.ticker)!=='core'){ h.track=trackFor(h.ticker); const s=document.querySelectorAll('.pf-t select')[i]; if(s) s.value=h.track; }   // 新列填了海外代號，就帶到海外倉
  if(f==='shares'){ if(h.shares<old&&h.shares>0) pfMarkCut(h); else delete h.cut; } else if(f==='ticker') delete h.cut; pfSave(); pfRecompute(); if(f==='ticker') pfFetchOne(PF.holdings[i].ticker); if(advOn()) advEdited(); }
async function pfFetchOne(t){
  t=pfNorm(t); if(!t) return;
  await pfRefresh([t]);
  PF.holdings.forEach((h,i)=>{ const el=document.getElementById('pfn-'+i); if(el&&!el.value&&h.name) el.value=h.name; });
  pfRecompute();
}
function pfAdd(){ advMark(); PF.holdings.push({ticker:'',name:'',track:'core',shares:0,cost:0}); pfSave(); renderPortfolio(); const a=document.querySelectorAll('.pf-t [data-f=ticker]'); if(a.length) a[a.length-1].focus(); }
function pfQuickAdd(t){ t=pfNorm(t); if(!t||PF.holdings.some(h=>h.ticker===t)) return; advMark(); PF.holdings.push({ticker:t,name:symName(t)||(curData&&curData.co)||'',track:trackFor(t),shares:0,cost:0}); pfSave(); pfActiveTab='holdings'; setMode('portfolio'); toast(`已加入，歸在${TRACKS[trackFor(t)].label}，請填股數與成本`); }
function pfDel(i){ const h=PF.holdings[i]; if(!h||(h.shares>0&&!confirm(`刪除 ${h.name||h.ticker}？`))) return; advMark(); PF.holdings.splice(i,1); pfSave(); renderPortfolio(); }
function pfSetCash(v){ advMark(); PF.cash=Math.max(0,Number(v)||0); pfSave(); pfRecompute(); }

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
    return {...h,t,price,value,cost,pl,plPct,chg:q.chg??null,chgPct:q.chgPct??null,dayPL:value!=null&&q.chg!=null?q.chg*h.shares*fx:null,ma20:q.ma20??null,maDist:q.maDist??null,date:q.date||null,industry:isUSFund(t)?'海外 ETF':q.industry||null};
  });
  const cash=Number(PF.cash)||0, gross=total+cash, byTrack={core:0,overseas:0,satellite:0,defense:0,cash}, byInd={}, tsmc={direct:0,via:0}, put=(k,v)=>{ if(v) byInd[k]=(byInd[k]||0)+v; }; let tech=0;
  // 產業用穿透算：0050 裡的台積電算進半導體，不能因為它是 ETF 就當成已分散
  rows.forEach(r=>{ if(r.value!=null){ byTrack[r.track]=(byTrack[r.track]||0)+r.value; const x=r.value*tsmcIn(r.t); put('半導體業',x); put(r.industry||'未分類',r.value-x);
    if(r.t==='2330.TW') tsmc.direct+=r.value; tsmc.via+=x; if(tw50(r.t)||US_TECH.has(r.t)||(!isUSFund(r.t)&&TECH_IND.test(r.industry||''))) tech+=r.value; } });
  const sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0), pl=sum('pl'), costBase=rows.reduce((s,r)=>s+(r.pl!=null?r.cost:0),0);
  return {rows,total,cash,gross,byTrack,byInd,tsmc,tech,pl,plPct:costBase?pl/costBase*100:null,dayPL:sum('dayPL'),dayPct:total?sum('dayPL')/(total-sum('dayPL'))*100:null};
}

// 紀律檢核（八條）。防禦倉與衛星倉是四層比例，分母跟資產配置一樣用投資金額；其餘上限占總資產
function pfRules(c){
  const g=c.gross||1, T=THRESHOLDS, w=tarGet(), P=planGet(), base=cashSplit(c).base, pc=v=>(v||0)/g*100, pb=v=>(v||0)/base*100, F=v=>v.toFixed(1)+'%', valued=c.rows.filter(r=>r.value!=null);
  const top=valued.filter(r=>posCap(r)).sort((a,b)=>b.value-a.value)[0], one=top?pc(top.value):0;
  const ind=Object.entries(c.byInd).filter(([k])=>!isFundInd(k)&&k!=='未分類').sort((a,b)=>b[1]-a[1])[0], maxInd=ind?pc(ind[1]):0, unk=pc(c.byInd['未分類']);   // 還不知道產業的部位不能當成一個產業，也不能直接算通過
  const sats=valued.filter(r=>r.track==='satellite'), maxSat=Math.max(0,...sats.map(r=>pc(r.value))), stop=sats.filter(r=>r.shares>0&&['loss','half','wait','rest'].includes(brokeState(r).st));
  return [
    {label:`防禦倉 ${w.defense}% 以上`, pass:pb(c.byTrack.defense)>=w.defense-.05, txt:F(pb(c.byTrack.defense))},
    P.reserve!=null?{label:'現金不低於預備金', pass:c.cash>=P.reserve, txt:F(pc(c.cash))}:{label:`現金 ${RESERVE_DEF}% 以上，還沒填預備金`, pass:pc(c.cash)>=RESERVE_DEF, txt:F(pc(c.cash))},
    {label:`單一個股低於 ${T.SINGLE_STOCK_MAX}%`, pass:one<T.SINGLE_STOCK_MAX, txt:'最大 '+F(one)},
    {label:`單一產業低於 ${T.SINGLE_SECTOR_MAX}%`, pass:maxInd+unk<T.SINGLE_SECTOR_MAX, txt:'最大 '+F(maxInd)+(unk?`，${F(unk)} 還不知道產業`:'')},
    {label:`科技股加 0050 低於 ${T.SINGLE_FACTOR_MAX}%`, pass:pc(c.tech)<T.SINGLE_FACTOR_MAX, txt:F(pc(c.tech))},
    {label:`衛星單檔低於 ${T.SAT_POSITION_MAX}%`, pass:maxSat<T.SAT_POSITION_MAX, txt:'最大 '+F(maxSat)},
    {label:`衛星倉不超過 ${w.satellite}%`, pass:pb(c.byTrack.satellite)<=w.satellite+.05, txt:F(pb(c.byTrack.satellite))},
    {label:'衛星倉沒有觸發停損', pass:!stop.length, txt:stop.length?stop.slice(0,2).map(r=>r.name||r.t).join('、')+(stop.length>2?`等 ${stop.length} 檔`:''):'無'}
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
const PF_TABS=['holdings','advisor','health','cash','decisions'];
const PF_TAB_ALIAS={inst:'health',stoploss:'health',monthly:'cash',sinking:'cash',mkttemp:'holdings'};
function pfSwitchTab(tab){ tab=PF_TAB_ALIAS[tab]||tab; pfActiveTab=PF_TABS.includes(tab)?tab:'holdings'; setMode('portfolio'); }

function renderPortfolio(){
  const el=document.getElementById('portfolio'); if(!el) return;
  const has=PF.holdings.length>0, tab=PF_TABS.includes(pfActiveTab)?pfActiveTab:'holdings';
  const empty=`<div class="welcome"><h1>還沒有持股</h1><p class="c-flat" style="margin:0 0 20px">填入代號、股數與成本，就能看到配置模型、紀律檢核與停損提醒。資料只存在這台裝置，不會上傳。</p>
    <div class="flex gap-2"><button class="btn pri" onclick="pfAdd()">新增第一檔</button><button class="btn" onclick="pfLoadTemplate()">載入範例清單</button></div></div>`;
  let html='';
  if(tab==='holdings') html=has?pfHoldingsHTML():empty;
  else if(tab==='advisor') html=advHTML();
  else if(tab==='health'){ const c=pfCompute(), g=c.gross||1;
    html=!has?empty:renderInstitutional()+`<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">${renderSatStopLoss(c)}${pfRiskHeatmap(c,g)}</div>`; }
  else if(tab==='cash') html=renderMonthlyPL()+`<div class="mt-6">${renderSinkingFund()}</div>`;
  else html=renderDecisionLog();
  el.innerHTML=`<div class="fade-in">${html}<p class="foot">個人紀律輔助工具，僅供參考，非投資建議</p></div>`;
  if(tab==='advisor'){ advPaint(); advLoad(); return; }
  if(tab==='holdings'&&has&&!mktTempData) fetchMarketIndicators().then(()=>pfRecompute()).catch(()=>{});   // 衛星倉能不能補、階梯要不要啟動，都看大盤，要跟總覽一致
  // 有報價過期就在背景更新（不擋畫面）
  const stale=PF.holdings.filter(h=>h.ticker&&!(pfPrices[h.ticker]&&Date.now()-(pfPrices[h.ticker].at||0)<QUOTE_TTL)).map(h=>h.ticker);
  if((tab==='holdings'||tab==='health')&&stale.length&&!pfLoading){ pfLoading=true; pfRefresh(stale).then(()=>{ pfRecompute(); checkAlerts(); }).finally(()=>setTimeout(()=>{ pfLoading=false; },60000)); }
}
function pfTableHTML(c,noCash){
  const g=c.gross||1, opt=sel=>Object.keys(TRACKS).map(k=>`<option value="${k}" ${k===sel?'selected':''}>${TRACKS[k].label}</option>`).join('');
  const row=(r,i)=>`<tr>
    <td class="c-id"><input data-f="ticker" value="${esc(r.ticker)}" onchange="pfEdit(${i},'ticker',this.value);this.value=(PF.holdings[${i}]||{}).ticker||this.value" placeholder="代號" aria-label="代號"><input id="pfn-${i}" value="${esc(r.name)}" onchange="pfEdit(${i},'name',this.value)" placeholder="名稱" aria-label="名稱"></td>
    <td class="c-in"><label>股數</label><input type="number" min="0" value="${r.shares||''}" placeholder="0" onchange="pfEdit(${i},'shares',this.value)" aria-label="股數"></td>
    <td class="c-in"><label>每股成本</label><input type="number" min="0" step="0.01" value="${PF.holdings[i].cost||''}" placeholder="可留空" onchange="pfEdit(${i},'cost',this.value)" aria-label="每股成本"></td>
    <td class="c-in"><label>軌道</label><select onchange="pfEdit(${i},'track',this.value)" aria-label="軌道">${opt(r.track)}</select></td>
    <td class="n c-px" id="pfc-price-${i}">${pfPxStr(r)}</td><td class="n c-val" id="pfc-val-${i}">${r.value!=null?Math.round(r.value).toLocaleString():'—'}</td>
    <td class="n c-wt" id="pfc-wt-${i}">${r.value!=null?(r.value/g*100).toFixed(1)+'%':'—'}</td><td class="n c-pl ${upCls(r.pl)}" id="pfc-pl-${i}">${pfPLstr(r)}</td>
    <td class="c-del"><button onclick="pfDel(${i})" aria-label="刪除 ${esc(r.name||r.ticker)}">×</button></td></tr>`;
  return `<div class="sheet" style="padding:0"><table class="pf-t"><thead><tr><th>標的</th><th class="n">股數</th><th class="n">每股成本</th><th>軌道</th><th class="n">現價</th><th class="n">市值</th><th class="n">占比</th><th class="n">損益</th><th></th></tr></thead><tbody>${c.rows.map(row).join('')}</tbody></table>
      <div class="flex justify-between items-center gap-3 px-4 py-3 border-t border-slate-200 flex-wrap">${noCash?'<span></span>':`<div class="flex items-center gap-x-5 gap-y-2 flex-wrap"><label class="flex items-center gap-2">現金 <input type="number" min="0" class="fld" style="width:120px" value="${PF.cash||''}" placeholder="0" onchange="pfSetCash(this.value)"></label><label class="flex items-center gap-2">其中預備金 <input type="number" min="0" class="fld" style="width:120px" value="${planGet().reserve??''}" placeholder="還沒填" onchange="planEdit('reserve',this.value)"></label></div>`}<button class="link c-mute" onclick="pfClear()">清空全部</button></div></div>`;
}
function pfHoldingsHTML(){
  const c=pfCompute();
  return `<div id="pfSummary">${pfSummaryHTML(c)}</div>
    <div class="flex items-center justify-between gap-3 flex-wrap mt-6 mb-2"><h2 class="h">持股明細 <span class="src" id="pfDate">${pfDateStr(c)}</span></h2><div class="flex gap-2 flex-wrap"><button class="btn" onclick="navTo('portfolio/advisor')">看顧問報告</button><button class="btn" onclick="pfAdd()">新增</button><button class="btn pri" id="pfRun" onclick="runPortfolio()">更新報價</button></div></div>
    ${pfTableHTML(c)}
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">
      <div class="space-y-4">${card(H('紀律檢核',srcBadge('framework'))+`<div id="pfRulesBox">${pfRulesHTML(c)}</div>`)}${card(renderAlerts())}</div>
      ${card(`<div id="pfAdviceBox">${allocHTML(c)}</div>`)}</div>`;
}
function pfDateStr(c){ const lv=Math.max(0,...c.rows.map(r=>(pfPrices[r.t]||{}).live||0)); if(lv&&liveSession()==='open') return esc(liveClock(lv))+' 盤中'; const d=c.rows.map(r=>r.date).filter(Boolean).sort().pop(); return d?esc(d)+' 收盤':PF.holdings.some(h=>h.shares>0)?'報價讀取中':'填入股數後開始計算'; }
function pfPxStr(r){ return r.price!=null?`${r.price.toLocaleString()}<small class="${upCls(r.chgPct)}">${sgn(r.chgPct,2,'%')}</small>`:'—'; }
function pfPLstr(r){ return r.pl!=null?`${sgn(r.pl,0)}<small>${sgn(r.plPct,1,'%')}</small>`:'—'; }

// ── 計算區塊 HTML（供 render 與就地更新共用）──
// 損益是哪一天的：假日或還沒開盤時，資料其實是上一個交易日
function dayLabel(c){ const d=c.rows.map(r=>r.value!=null&&r.date).filter(Boolean).sort().pop(); return !d||d===twNow().date?'今日':fmtDate(d)+' '; }
function pfSummaryHTML(c){
  const g=c.gross||1, priced=c.rows.some(r=>r.value!=null), st=(l,v,s,cls)=>`<div><span>${l}</span><b class="${cls||''}">${v}</b>${s?`<span>${s}</span>`:''}</div>`;
  return `<div class="stats" style="margin:0;border-top:0">${st('總市值，含現金',Math.round(c.gross).toLocaleString(),pfMissing(c).length?`少算 ${pfMissing(c).length} 檔，等報價`:'')}${st(dayLabel(c)+'損益',priced?sgn(c.dayPL,0):'—',priced?sgn(c.dayPct,2,'%'):'',upCls(c.dayPL))}${st('總損益',priced&&c.plPct!=null?sgn(c.pl,0):'—',c.plPct!=null?sgn(c.plPct,1,'%'):'',upCls(c.pl))}${st('紀律檢核',c.gross&&!pfMissing(c).length?(L=>L.filter(r=>r.pass).length+` / ${L.length} 項通過`)(pfRules(c)):'—')}</div>`;
}
function pfRulesHTML(c){
  if(!c.gross) return NO('填入股數後開始檢核。');
  const miss=pfMissing(c); if(miss.length) return `<p class="c-warn">${esc(missText(miss))}，占比算不準，先不檢核。請確認代號，或按上面的「更新報價」。</p>`;
  return `<table class="w-full"><tbody>${pfRules(c).map(r=>`<tr class="border-b border-slate-100 last:border-0"><td class="py-2">${dot(r.pass?'good':'bad')}<span class="ml-2">${r.label}</span></td><td class="py-2 text-right font-semibold ${r.pass?'':'c-bad'}">${esc(r.txt)}</td></tr>`).join('')}</tbody></table>`;
}
// 只就地更新計算結果（不重建輸入框，不失焦）
function pfRecompute(){
  if(appMode==='home'){ hmPaint(); return; }
  if(appMode!=='portfolio') return;
  if(advOn()){ pfCells(pfCompute()); advPaint(); return; }
  if(!PF.holdings.length||pfActiveTab!=='holdings'||!document.getElementById('pfSummary')){ if(!document.getElementById('portfolio').contains(document.activeElement)||!PF.holdings.length) renderPortfolio(); return; }
  const c=pfCompute(), set=pfSet; pfCells(c);
  set('pfSummary',pfSummaryHTML(c)); set('pfRulesBox',pfRulesHTML(c)); set('pfAdviceBox',allocHTML(c)); set('pfDate',pfDateStr(c));
}
const pfSet=(id,h)=>{ const e=document.getElementById(id); if(e) e.innerHTML=h; };
function pfCells(c){ // 持股表格的計算欄位；持股頁與資產顧問共用
  const g=c.gross||1, set=pfSet;
  c.rows.forEach((r,i)=>{ set('pfc-price-'+i,pfPxStr(r)); set('pfc-val-'+i,r.value!=null?Math.round(r.value).toLocaleString():'—'); set('pfc-wt-'+i,r.value!=null?(r.value/g*100).toFixed(1)+'%':'—');
    const pl=document.getElementById('pfc-pl-'+i); if(pl){ pl.className='n c-pl '+upCls(r.pl); pl.innerHTML=pfPLstr(r); } });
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
  return card(H('衛星倉停損',srcBadge('data',(sats[0]||{}).date))+(sats.length?`<table class="w-full"><tbody>${sats.map(r=>{ const s=brokeState(r).st==='loss'?{label:`虧損 ${Math.abs(r.plPct).toFixed(1)}%，停損`,signal:'red'}:stopLossLight(r.maDist);
    return `<tr class="border-b border-slate-100 last:border-0"><td class="py-2">${dot(tone[s.signal])}<span class="ml-2">${esc(r.name||r.ticker)}</span></td><td class="py-2 text-xs c-mute">${r.price!=null?r.price.toLocaleString()+' / 月線 '+(r.ma20?r.ma20.toLocaleString(undefined,{maximumFractionDigits:1}):'—'):''}</td><td class="py-2 text-right ${upCls(r.maDist)}">${sgn(r.maDist,1,'%')}</td><td class="py-2 pl-3 text-right ${s.signal==='red'?'c-bad font-semibold':''}">${s.label}</td></tr>`; }).join('')}</tbody></table><p class="text-xs c-mute mt-2">虧損達成本的 ${Math.abs(THRESHOLDS.SAT_LOSS_ALERT)}% 就全部停損；低於月線超過 3% 視為跌破，先減一半。沒填成本的只能看月線。</p>`:NO('沒有衛星倉持股。')));
}

// ─── 台股溫度計：分數越高越熱 ─────────────────────────────
let mktTempData=null;
async function fetchMarketIndicators(){
  const [tx,per,mg,inst]=await Promise.all([ fmGet('TaiwanStockPrice','TAIEX',daysAgo(370),{silent:true}), fmGet('TaiwanStockPER','2330',daysAgo(400),{silent:true}),
    fmGet('TaiwanStockTotalMarginPurchaseShortSale','',daysAgo(45),{silent:true}), fmGet('TaiwanStockTotalInstitutionalInvestors','',daysAgo(12),{silent:true}) ]);
  const by=a=>a.slice().sort((x,y)=>x.date<y.date?-1:1), out={};
  const p=by(tx).filter(x=>+x.close>0), n=p.length;
  if(n){ const q=p.slice(-130), hi=p.filter(x=>x.date>=daysAgo(366)).reduce((a,x)=>Math.max(+x.max||0,+x.close)>a[0]?[Math.max(+x.max||0,+x.close),x.date]:a,[0,'']); out.closes=q.map(x=>+x.close); out.dates=q.map(x=>x.date); out.dailyDate=p[n-1].date; [out.peak,out.peakDate]=hi; }   // 一年內盤中最高點，加碼階梯用
  if(n>1){ out.taiex=+p[n-1].close; out.date=p[n-1].date; out.taiexChg=out.taiex-p[n-2].close; out.taiexPct=out.taiexChg/p[n-2].close*100;
    if(n>=60){ const m=p.slice(-60).reduce((s,x)=>s+ +x.close,0)/60; out.deviation=(out.taiex/m-1)*100; } }
  const pe=by(per).map(x=>+x.PER).filter(v=>v>0); if(pe.length>60) out.pePctile=pe.filter(v=>v<pe[pe.length-1]).length/pe.length*100;
  const mm=by(mg).filter(x=>x.name==='MarginPurchaseMoney'); if(mm.length>20) out.marginChg20=(mm[mm.length-1].TodayBalance/mm[mm.length-21].TodayBalance-1)*100;
  const tot=by(inst).filter(x=>x.name==='total'), f=by(inst).filter(x=>x.name==='Foreign_Investor'), net=x=>(x.buy-x.sell)/1e8;
  if(tot.length){ out.instNet=net(tot[tot.length-1]); out.instDate=tot[tot.length-1].date; out.instNet5=tot.slice(-5).reduce((s,x)=>s+net(x),0); if(f.length) out.foreignNet=net(f[f.length-1]); }
  if(!Object.keys(out).length) throw new Error('FinMind 沒有回應，可能是免費額度用完');
  mktTempData=out; if(LIVE.idx) liveIndex(LIVE.idx);
  return out;
}
function calcMktTemp(ind){
  const F=[], add=(label,v,txt,steps)=>{ if(v==null) return; const s=steps.find(([lim])=>v>=lim)[1]; F.push({label,val:txt,s,tone:s>=10?'hot':s<=-10?'cold':'mid'}); };
  add('加權指數離季線',ind.deviation,sgn(ind.deviation,1,'%'),[[10,20],[5,10],[-5,0],[-10,-10],[-1e9,-20]]);
  add('台積電本益比，近一年位置',ind.pePctile,'第 '+Math.round(ind.pePctile)+' 百分位',[[80,20],[60,10],[40,0],[20,-10],[-1e9,-20]]);
  add('融資餘額 20 日變化',ind.marginChg20,sgn(ind.marginChg20,1,'%'),[[15,15],[5,8],[-5,0],[-10,-8],[-1e9,-15]]);
  if(!F.length) return null;
  const score=Math.max(0,Math.min(100,50+F.reduce((s,f)=>s+f.s,0)));
  const level=score<40?{label:'偏冷',v:'accent',advice:'評價與槓桿都在低檔，照自己的計畫分批投入，不用一次買完。'}:score<70?{label:'中性',v:'warn',advice:'維持目標配置，衛星倉照紀律停損。'}:{label:'偏熱',v:'bad',advice:'評價或槓桿偏高，留足現金，衛星倉停損收緊。'};
  return {score,level,factors:F};
}

// ─── 收支：月度損益 ──────────────────────────────────────
const PL_KEY='kaku_monthly_pl_v1';
function getPLData(){ return lsGet(PL_KEY,{}); }
function savePLData(d){ try{ localStorage.setItem(PL_KEY,JSON.stringify(d)); }catch(e){} }
const numField=(id,label,val,on,ph='0')=>`<label class="row-in"><span>${label}</span><input class="fld" type="number" id="${id}" value="${val||''}" placeholder="${ph}" onchange="${on}"></label>`;
function plSumHTML(m){
  const v=k=>Number(m[k])||0, inc=v('salary')+v('bonus')+v('divIncome'), exp=v('fixedExp')+v('varExp'), op=inc-exp, inv=v('invest'), p=x=>(x/inc*100).toFixed(1)+'%', net=op+v('unrealized'), nt=x=>(x<0?'−':'')+Math.abs(Math.round(x)).toLocaleString();
  const row=(l,x,c='')=>`<div class="flex justify-between py-2 border-b border-slate-100"><span class="c-flat">${l}</span><b class="${c}">${nt(x)}</b></div>`;
  return row('收入',inc)+row('支出',-exp)+row('結餘',op,op<0?'c-bad':'')+(inv?row('其中投入投資',inv)+row('剩下的現金',op-inv,op-inv<0?'c-bad':''):'')+row('投資未實現損益',v('unrealized'),upCls(v('unrealized')))+`<div class="flex justify-between items-baseline pt-3"><span>本月淨變化</span><b style="font-size:26px" class="${net<0?'c-bad':''}">${nt(net)}</b></div>`+(inc>0?`<p class="c-flat mt-1">投資率 <b>${p(inv)}</b>　儲蓄率 <b>${p(op)}</b> <span class="src">投資是結餘的一部分，不是支出</span></p>`:'')+(!inv&&v('fixedExp')>0?'<p class="c-warn mt-1">定期定額如果填在固定支出，請移到「投資」那一格，投資率才會對。</p>':'');
}
function renderMonthlyPL(){
  const now=new Date(), ym=`${now.getFullYear()}-${pad(now.getMonth()+1)}`, m=getPLData()[ym]||{}, f=(k,l,ph)=>numField('pl_'+k,l,m[k],`savePLField('${ym}','${k}',this.value)`,ph);
  return `<h2 class="h mb-3">${ym} 收支 <span class="src">每月更新一次，只存本機</span></h2><div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
    ${card(`<p class="src mb-1">收入</p>${f('salary','薪資')+f('bonus','獎金')+f('divIncome','股息')}<p class="src mb-1 mt-4">支出</p>${f('fixedExp','固定支出','房租、保費')+f('varExp','變動支出','生活費')}<p class="src mb-1 mt-4">投資</p>${f('invest','定期定額與加碼','這個月投入')}${f('unrealized','未實現損益','可為負數')}`)}
    ${card(`<div id="plSum">${plSumHTML(m)}</div>`)}</div>`;
}
function savePLField(ym,field,val){
  if(!/^\d{4}-\d{2}$/.test(ym)||!['salary','bonus','divIncome','fixedExp','varExp','invest','unrealized'].includes(field)) return;
  const data=getPLData(); data[ym]={...(data[ym]||{}),[field]:Number(val)||0}; savePLData(data);
  const el=document.getElementById('plSum'); if(el) el.innerHTML=plSumHTML(data[ym]);
}

// ─── 沉沒基金 ────────────────────────────────────────────
const SF_KEY='kaku_sinking_fund_v1';
const SF_DEFAULTS=[
  {name:'保費',annual:0},
  {name:'紅包',annual:0},
  {name:'旅遊',annual:0}
];
function getSFData(){ return lsGet(SF_KEY,[]).filter(x=>x&&typeof x==='object'); }
function saveSFData(d){ try{ localStorage.setItem(SF_KEY,JSON.stringify(d)); }catch(e){} }
function sfProgress(it){ const now=new Date(), target=Math.round(it.annual*(now.getMonth()+now.getDate()/30)/12), bal=Number(it.balance)||0; return {target,bal,ok:bal>=target,pct:target?Math.min(100,bal/target*100):0}; }
function sfBarHTML(it){ const p=sfProgress(it); if(!(it.annual>0)) return '<p class="text-xs c-mute" style="margin:8px 0 6px">填一年要花多少，就會算出每個月該存的金額。</p>'; return `<div style="height:8px;background:var(--line-2);margin:8px 0 6px"><i style="display:block;height:8px;width:${p.pct}%;background:var(--${p.ok?'good':'warn'})"></i></div><p class="text-xs c-flat">到今天應存 ${p.target.toLocaleString()}，${p.ok?'已達標':'還差 '+(p.target-p.bal).toLocaleString()}</p>`; }
function renderSinkingFund(){
  let items=getSFData(); if(!items.length){ items=SF_DEFAULTS.map(x=>({...x,balance:0})); saveSFData(items); }
  return `<h2 class="h mb-3">沉沒基金 <span class="src" id="sfSum">${sfSum(items)}</span></h2>
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">${items.map((it,i)=>card(`<div class="flex justify-between items-baseline"><b>${esc(it.name)}</b></div><div id="sf-${i}">${sfBarHTML(it)}</div>${numField('sfa-'+i,'一年要花',it.annual,`sfUpdate(${i},this.value,'annual')`)}${numField('sfv-'+i,'已存',it.balance,`sfUpdate(${i},this.value)`)}`)).join('')}</div>`;
}
const sfSum=a=>`把一年一次的大額支出攤到每個月，每月存 ${Math.round(a.reduce((s,i)=>s+(Number(i.annual)||0),0)/12).toLocaleString()}`;
function sfUpdate(i,val,k){ const items=getSFData(); if(!items[i]) return; items[i][k==='annual'?'annual':'balance']=Math.max(0,Number(val)||0); saveSFData(items); pfSet('sf-'+i,sfBarHTML(items[i])); pfSet('sfSum',sfSum(items)); }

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
