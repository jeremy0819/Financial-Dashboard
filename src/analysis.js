// ─── analysis.js ─────────────────────────────────────────
// 個股分析：FinMind 資料層、規則引擎（檢核 → 分數 → 傾向）、六層次分析 Tab、AI 質化分析
// 依賴：core.js、live.js、index.html 的 DB / TABS / DB_DATE
// ─────────────────────────────────────────────────────────

// ─── FINMIND REAL-DATA LAYER ─────────────────────────────
// v9.1：5 分鐘記憶體快取 + 同 URL 請求合併（降低 FinMind 429/402）
//       檢查 HTTP 與 JSON status；外部字串在入口就剝除 HTML 特殊字元
const FM_TTL=5*60*1000, fmCache=new Map(), fmInflight=new Map();
let fmWarnAt=0;
function fmWarn(code,silent){
  if(silent) return;
  if(Date.now()-fmWarnAt<30000) return; fmWarnAt=Date.now();
  toast(code===402||code===429?'FinMind 免費額度暫時用完，請稍後再試':`FinMind 回應異常（${code}）`,'warn');
}
function fmClean(row){ const o={}; for(const k of Object.keys(row||{})){ const v=row[k]; o[k]=typeof v==='string'?v.replace(/[<>"'`]/g,''):v; } return o; }
function fmGet(dataset,id,start,opt){
  const silent=!!(opt&&opt.silent), url=`${FM}?dataset=${encodeURIComponent(dataset)}${id?'&data_id='+encodeURIComponent(id):''}&start_date=${encodeURIComponent(start)}`;
  const hit=fmCache.get(url);
  if(hit&&Date.now()-hit.t<FM_TTL) return Promise.resolve(hit.data);
  if(fmInflight.has(url)) return fmInflight.get(url);
  const p=(async()=>{
    const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),10000); // 10s 超時
    try{
      const r=await fetch(url,{signal:ctrl.signal});
      if(!r.ok){ fmWarn(r.status,silent); return []; }
      const j=await r.json();
      if(j&&j.status!=null&&j.status!==200){ fmWarn(j.status,silent); return []; }
      const data=(j&&Array.isArray(j.data))?j.data.map(fmClean):[];
      if(data.length){ fmCache.set(url,{t:Date.now(),data}); if(fmCache.size>300) fmCache.delete(fmCache.keys().next().value); }
      return data;
    }catch(e){ return []; }
    finally{ clearTimeout(timer); fmInflight.delete(url); }
  })();
  fmInflight.set(url,p);
  return p;
}
// 簡單移動平均：回傳與 arr 等長陣列，前 p-1 筆為 null
function sma(arr,p){
  return arr.map((_,i)=>{ if(i<p-1) return null; let s=0; for(let k=i-p+1;k<=i;k++) s+=arr[k]; return +(s/p).toFixed(2); });
}
// 還原股票分割 / 面額變更：台股單日漲跌上限 10%，跳空超過 12% 只可能是公司行動，前段股價等比例調整
function adjSplit(close,isTW=true){
  const c=close.slice(); let hit=false;
  for(let i=c.length-1;i>0;i--){ const k=c[i]/c[i-1], lim=isTW?0.12:0.45; if(Number.isFinite(k)&&k>0&&Math.abs(k-1)>lim){ for(let j=0;j<i;j++) c[j]*=k; hit=true; } }
  return {c,hit};
}
// 日收盤 + 5條技術均線（5/10/月20/季60/半年120），只顯示最近約120個交易日
function buildTech(prices,closeKey){
  const sorted=prices.filter(p=>Number(p[closeKey])>0).sort((a,b)=>a.date<b.date?-1:1); // 無成交日 close=0，剔除
  const dates=sorted.map(p=>p.date);
  const {c:close,hit}=adjSplit(sorted.map(p=>Number(p[closeKey])),closeKey==='close');
  const ma={5:sma(close,5),10:sma(close,10),20:sma(close,20),60:sma(close,60),120:sma(close,120)};
  const N=Math.min(120,close.length), s=close.length-N, sl=a=>a.slice(s);
  return { labels:dates.slice(s), adj:hit&&s<close.length, full:close, close:sl(close), ma5:sl(ma[5]), ma10:sl(ma[10]), ma20:sl(ma[20]), ma60:sl(ma[60]), ma120:sl(ma[120]) };
}
// 均線排列：收盤、月線（20 日）、季線（60 日）。首頁清單與個股頁共用，結論才不會打架
const avgN=(a,n)=>a.length>=n?a.slice(-n).reduce((x,y)=>x+y,0)/n:null;
function techSignal(c){
  const last=c[c.length-1], m20=avgN(c,20), m60=avgN(c,60); if(m20==null) return null;
  const bull=last>m20&&(m60==null||m20>m60), bear=last<m20&&(m60==null||m20<m60);
  return {label:bull?'多頭排列':bear?'空頭排列':'盤整',tone:bull?'good':bear?'bad':'warn',note:m60!=null?(last>=m60?'站上':'跌破')+'季線 '+m60.toFixed(m60<100?1:0):'季線資料不足'};
}
// 由真實數據產生「即時數據訊號」（技術面/估值/營收/毛利），tone: good/warn/bad
function buildSignals(real){
  const s={}; const t=real.tech;
  if(t&&t.full&&t.full.length){ const x=techSignal(t.full); if(x) s.tech=x; }
  if(real.perPctile!=null&&real.per!=null){
    const p=real.perPctile;
    s.val={label:p<=30?'本益比相對偏低':p>=70?'本益比相對偏高':'本益比區間中段',tone:p<=30?'good':p>=70?'bad':'warn',
      note:'P/E '+real.per+'x ｜ 近一年第 '+Math.round(p)+' 百分位'};
  }
  if(real.revYoY!=null){
    s.rev={label:real.revYoY>=10?'營收動能強勁':real.revYoY>=0?'營收大致持平':'營收年減',tone:real.revYoY>=10?'good':real.revYoY>=0?'warn':'bad',
      note:'最新月營收年增 '+real.revYoY.toFixed(1)+'%'};
  }
  if(real.grossM!=null&&real.grossMPrev!=null){
    const d=real.grossM-real.grossMPrev;
    s.margin={label:d>=0.5?'毛利率改善':d<=-0.5?'毛利率下滑':'毛利率持平',tone:d>=0.5?'good':d<=-0.5?'bad':'warn',
      note:'毛利率 '+real.grossM.toFixed(1)+'%（季變動 '+(d>=0?'+':'')+d.toFixed(1)+'pt）'};
  }
  if(real.inst&&real.inst.fSum5!=null){
    const f=real.inst.fSum5;
    s.chip={label:f>0?'外資近5日買超':f<0?'外資近5日賣超':'外資近5日中性',tone:f>0?'good':f<0?'bad':'warn',
      note:'外資5日 '+(f>0?'+':'')+f.toLocaleString()+' 張 ｜ 最新日 '+(real.inst.fLast>0?'+':'')+real.inst.fLast.toLocaleString()+' 張'};
  }
  return s;
}

// ─── 解析：完整分析與首頁清單共用 ───────────────────────
function parsePER(real,per){
  if(per.length){ const last=per[per.length-1]; const rnd=v=>v!=null?+Number(v).toFixed(2):null;
    real.per=rnd(last.PER); real.pbr=rnd(last.PBR); real.divYield=rnd(last.dividend_yield); real.perDate=last.date;
    if(!(real.per>0)) real.per=null; // 虧損公司 PER 為 0，視為沒有
    const arr=per.map(x=>Number(x.PER)).filter(v=>v>0).sort((a,b)=>a-b), q=p=>arr[Math.round((arr.length-1)*p)];
    if(arr.length>20&&real.per){ real.perPctile=arr.filter(v=>v<real.per).length/arr.length*100; real.perBand={min:arr[0],lo:q(.1),mid:q(.5),p70:q(.7),hi:q(.9),max:arr[arr.length-1]}; } }
}
function parseRev(real,rev){
  // 月營收趨勢 + 年增率
  if(rev.length){
    const sorted=rev.slice().sort((a,b)=>a.date<b.date?-1:1);
    const last12=sorted.slice(-12);
    const ago=r=>sorted.find(x=>x.revenue_year===r.revenue_year-1&&x.revenue_month===r.revenue_month), g=r=>{ const a=ago(r); return a&&a.revenue>0?(r.revenue/a.revenue-1)*100:null; };
    const l3=sorted.slice(-3), p3=l3.map(ago); if(l3.length===3&&p3.every(Boolean)) real.revYoY3=(l3.reduce((s,r)=>s+r.revenue,0)/p3.reduce((s,r)=>s+r.revenue,0)-1)*100;
    real.revSeries={ yoy:last12.map(g), labels:last12.map(r=>`${r.revenue_year}-${pad(r.revenue_month)}`), values:last12.map(r=>Number(r.revenue)/1e8) };
    const newest=sorted[sorted.length-1]; real.revDate=`${newest.revenue_year}-${pad(newest.revenue_month)}`;
    const yearAgo=sorted.find(r=>r.revenue_year===newest.revenue_year-1 && r.revenue_month===newest.revenue_month);
    if(yearAgo) real.revYoY=((newest.revenue-yearAgo.revenue)/yearAgo.revenue*100);
  }
}
function parseFin(real,fin){
  // 最新與前一期財報利潤率 + EPS
  if(fin.length){
    const byDate={};
    fin.forEach(r=>{ (byDate[r.date]=byDate[r.date]||{})[r.type]=Number(r.value); });
    const dates=Object.keys(byDate).sort();
    const gm=q=>(q&&q.Revenue&&q.GrossProfit!=null)?q.GrossProfit/q.Revenue*100:null;
    const q=byDate[dates[dates.length-1]], qp=dates.length>1?byDate[dates[dates.length-2]]:null;
    real.finDate=dates[dates.length-1];
    if(q&&q.Revenue){
      real.grossM=gm(q);
      if(q.OperatingIncome!=null) real.opM=q.OperatingIncome/q.Revenue*100;
      const net=q.IncomeAfterTaxes!=null?q.IncomeAfterTaxes:q.TotalConsolidatedProfitForThePeriod;
      if(net!=null) real.netM=net/q.Revenue*100;
    }
    real.grossMPrev=gm(qp);
    if(qp&&qp.Revenue){
      real.opMPrev=qp.OperatingIncome!=null?qp.OperatingIncome/qp.Revenue*100:null;
      const netp=qp.IncomeAfterTaxes!=null?qp.IncomeAfterTaxes:qp.TotalConsolidatedProfitForThePeriod;
      if(netp!=null) real.netMPrev=netp/qp.Revenue*100;
    }
    if(q&&q.EPS!=null) real.eps=q.EPS;
  }
}
function parseInst(real,inst){
  // 三大法人（外資/投信/自營）每日淨額（張＝股/1000）
  if(inst.length){
    const byD={};
    inst.forEach(r=>{ const d=byD[r.date]=byD[r.date]||{f:0,t:0,d:0}; const net=(Number(r.buy)-Number(r.sell))/1000;
      if(r.name==='Foreign_Investor') d.f+=net; else if(r.name==='Investment_Trust') d.t+=net; else d.d+=net; });
    const ds=Object.keys(byD).sort(), tail=ds.slice(-20), L=ds[ds.length-1];
    const sum5=k=>ds.slice(-5).reduce((s,d)=>s+byD[d][k],0), fSum5=sum5('f');
    let fRun=0; for(let i=ds.length-1;i>=0;i--){ const x=Math.sign(byD[ds[i]].f); if(!x||(fRun&&x!==Math.sign(fRun))) break; fRun+=x; }   // 外資連續買（正）或賣（負）幾天
    real.inst={ dates:tail, foreign:tail.map(d=>+byD[d].f.toFixed(0)), trust:tail.map(d=>+byD[d].t.toFixed(0)), dealer:tail.map(d=>+byD[d].d.toFixed(0)),
      lastDate:L, fLast:+byD[L].f.toFixed(0), tLast:+byD[L].t.toFixed(0), dLast:+byD[L].d.toFixed(0), fSum5:+fSum5.toFixed(0), tSum5:+sum5('t').toFixed(0), fRun };
  }
}

async function fetchReal(ticker){
  const isTW=/\.TWO?$/.test(ticker);
  const real={ isTW, market:isTW?'台股':'美股', revSeries:null, name:null, industry:null,
    price:null, priceStr:null, per:null, pbr:null, divYield:null,
    grossM:null, grossMPrev:null, opM:null, netM:null, eps:null, revYoY:null, tech:null,
    inst:null, margin:null, fcfReal:null, divHist:null, cashYield:null,
    asOf:null, priceDate:null, change:null, changePct:null, perPctile:null, perDate:null, revDate:null, finDate:null, signals:{} };

  if(isTW){
    const id=ticker.replace(/\.TWO?$/,'');
    const [px,per,rev,fin,inst,marg,cf,div,info]=await Promise.all([
      fmGet('TaiwanStockPrice',id,daysAgo(500)),
      fmGet('TaiwanStockPER',id,daysAgo(400)),
      fmGet('TaiwanStockMonthRevenue',id,daysAgo(800)),
      fmGet('TaiwanStockFinancialStatements',id,daysAgo(420)),
      fmGet('TaiwanStockInstitutionalInvestorsBuySell',id,daysAgo(80)),
      fmGet('TaiwanStockMarginPurchaseShortSale',id,daysAgo(80)),
      fmGet('TaiwanStockCashFlowsStatement',id,daysAgo(420)),
      fmGet('TaiwanStockDividend',id,daysAgo(1900)),
      fmGet('TaiwanStockInfo',id,daysAgo(30))
    ]);
    const pxs=px.filter(p=>Number(p.close)>0).sort((a,b)=>a.date<b.date?-1:1);
    if(pxs.length){ const n=pxs.length,last=pxs[n-1]; real.price=Number(last.close); real.priceStr='NT$'+real.price.toLocaleString(); real.priceDate=last.date; real.asOf=last.date;
      if(n>1){ const prev=Number(pxs[n-2].close); real.change=real.price-prev; real.changePct=prev?real.change/prev*100:null; } }
    parsePER(real,per);
    parseRev(real,rev);
    parseFin(real,fin);
    parseInst(real,inst);
    // 融資融券餘額（張）
    if(marg.length){
      const s=marg.slice().sort((a,b)=>a.date<b.date?-1:1), last=s[s.length-1], prev=s.length>1?s[s.length-2]:null;
      real.margin={ date:last.date, mBal:Number(last.MarginPurchaseTodayBalance), sBal:Number(last.ShortSaleTodayBalance),
        mChg:prev?Number(last.MarginPurchaseTodayBalance)-Number(prev.MarginPurchaseTodayBalance):null };
    }
    // 真實自由現金流＝營業現金流＋資本支出(負值)；季報為當年累計
    if(cf.length){
      const byD={}; cf.forEach(r=>{ (byD[r.date]=byD[r.date]||{})[r.type]=Number(r.value); });
      const ds=Object.keys(byD).sort(), q=byD[ds[ds.length-1]];
      const ocf=q?(q.CashFlowsFromOperatingActivities!=null?q.CashFlowsFromOperatingActivities:q.NetCashInflowFromOperatingActivities):null;
      const capex=q&&q.PropertyAndPlantAndEquipment!=null?q.PropertyAndPlantAndEquipment:null;
      if(ocf!=null) real.fcfReal={ date:ds[ds.length-1], ocf, capex, fcf:capex!=null?ocf+capex:ocf };
    }
    // 股利：近年現金股利 + 近12月現金殖利率
    if(div.length){
      const recs=div.map(r=>({ ex:r.CashExDividendTradingDate||'', cash:Number(r.CashEarningsDistribution||0)+Number(r.CashStatutorySurplus||0) })).filter(r=>r.cash>0&&r.ex);
      const byY={}; recs.forEach(r=>{ const y=r.ex.slice(0,4); byY[y]=(byY[y]||0)+r.cash; });
      const years=Object.keys(byY).filter(y=>/^\d{4}$/.test(y)).sort();
      if(years.length) real.divHist=years.slice(-5).map(y=>({y,cash:+byY[y].toFixed(2)}));
      const cutoff=daysAgo(365), ttm=recs.filter(r=>r.ex>=cutoff).reduce((s,r)=>s+r.cash,0);
      if(real.price){ if(ttm>0) real.cashYield=+(ttm/real.price*100).toFixed(2);
        else if(real.divHist) real.cashYield=+(real.divHist[real.divHist.length-1].cash/real.price*100).toFixed(2); }
    }
    // 公司名稱 / 產業別
    if(info.length){ real.name=info[0].stock_name||null; real.industry=info[0].industry_category||null; }
    if(real.per){ const p=pxs.find(x=>x.date===real.perDate)||pxs[pxs.length-1]; if(p) real.ttmEps=Number(p.close)/real.per; }   // 盤中股價會動，近四季每股盈餘不會
    real.tech=pxs.length?buildTech(pxs,'close'):null;
  } else {
    const px=(await fmGet('USStockPrice',ticker,daysAgo(500))).filter(p=>Number(p.Close)>0).sort((a,b)=>a.date<b.date?-1:1);
    if(px.length){ const n=px.length,last=px[n-1]; real.price=Number(last.Close); real.priceStr='$'+real.price.toLocaleString(); real.priceDate=last.date; real.asOf=last.date;
      if(n>1){ const prev=Number(px[n-2].Close); real.change=real.price-prev; real.changePct=prev?real.change/prev*100:null; } }
    real.tech=px.length?buildTech(px,'Close'):null;
  }
  // 沒抓到任何價格 → 視為失敗
  if(real.price==null) return null;
  if(LIVE.q.has(ticker)) liveTouch(real,LIVE.q.get(ticker));   // 有盤中報價就換上最新價
  const m20=real.tech&&real.tech.ma20.slice(-1)[0]; if(m20) real.maDist=(real.price-m20)/m20*100;
  const yr=(real.tech?real.tech.full:[]).slice(-245); if(yr.length>200){ const lo=Math.min(...yr),hi=Math.max(...yr); real.range={lo,hi}; real.rangePos=hi>lo?(real.price-lo)/(hi-lo)*100:null; }
  real.signals=buildSignals(real);
  return real;
}

// ─── 規則引擎：把真實數據換成「檢核 → 分數 → 傾向」（v10）──────
// 每一條都來自 FinMind 數字；抓不到的項目列為「沒有資料」，不猜、不補。
function buildChecks(r){
  const out=[], add=(dim,label,tone,val,note,info)=>out.push({dim,label,tone,val,note:note||'',info:!!info}), T=(v,g,w)=>v>=g?'good':v>=w?'warn':'bad';
  if(!r) return out;
  if(r.grossM!=null) add('財務','毛利率',T(r.grossM,30,15),r.grossM.toFixed(1)+'%','30% 以上為佳');
  if(r.opM!=null) add('財務','營業利益率',T(r.opM,10,0),r.opM.toFixed(1)+'%','10% 以上為佳');
  if(r.netM!=null) add('財務','稅後淨利率',T(r.netM,8,0),r.netM.toFixed(1)+'%','8% 以上為佳');
  if(r.fcfReal) add('財務','自由現金流',r.fcfReal.fcf>0?'good':'bad',fmtBig(r.fcfReal.fcf),'當年累計，營業現金流減資本支出，不計分',true);
  if(r.revYoY!=null) add('成長','月營收年增',T(r.revYoY,10,0),sgn(r.revYoY,1,'%'),(r.revDate||'')+' 單月');
  if(r.revYoY3!=null) add('成長','近三月營收年增',T(r.revYoY3,10,0),sgn(r.revYoY3,1,'%'),'三個月合計，排除單月波動');
  const tri=calcTripleRate(r);
  if(tri) add('成長','三率季變動',tri.rising>=2?'good':tri.falling>=2?'bad':'warn',tri.rising+' 升 '+tri.falling+' 降','毛利率、營益率、淨利率');
  if(r.perPctile!=null) add('估值','本益比位置',r.perPctile<=35?'good':r.perPctile<=70?'warn':'bad','第 '+Math.round(r.perPctile)+' 百分位','相對自己近一年，越低越便宜');
  const y=r.divYield!=null?r.divYield:r.cashYield;
  if(y!=null) add('股利','現金殖利率',T(y,4,2),y.toFixed(2)+'%','4% 以上為佳');
  if(r.inst&&r.inst.fSum5!=null) add('籌碼','外資近五日',r.inst.fSum5>0?'good':r.inst.fSum5<0?'bad':'warn',sgn(r.inst.fSum5,0)+' 張','買賣超合計');
  if(r.inst&&r.inst.tSum5!=null) add('籌碼','投信近五日',r.inst.tSum5>0?'good':r.inst.tSum5<0?'bad':'warn',sgn(r.inst.tSum5,0)+' 張','買賣超合計');
  const s=r.signals&&r.signals.tech;
  if(s) add('技術','均線排列',s.tone,s.label,s.note);
  if(r.maDist!=null) add('技術','距月線',r.maDist>=0?'good':r.maDist>-3?'warn':'bad',sgn(r.maDist,1,'%'),'收盤價與 20 日均線');
  if(!r.isTW&&r.rangePos!=null) add('技術','近一年價格位置',r.rangePos>=50?'good':r.rangePos>=25?'warn':'bad','第 '+Math.round(r.rangePos)+' 百分位','相對近一年高低點，不計分',true);
  return out;
}
const DIMS=['財務','成長','估值','籌碼','技術','股利'];
function dimScores(checks){ return DIMS.map(d=>{ const c=checks.filter(x=>x.dim===d&&!x.info); return c.length?Math.round(c.reduce((s,x)=>s+(x.tone==='good'?100:x.tone==='warn'?50:0),0)/c.length):null; }); }
// 四位分析師各看一塊，等權平均；少於 3 位有資料就不下結論。首頁、個股頁、比較頁都用這個結論
const ANALYSTS=[['fund','基本面',['財務','成長']],['value','估值',['估值','股利']],['chip','籌碼',['籌碼']],['tech','技術面',['技術']]];
const stOf=v=>v==null?null:v>=65?1:v<40?-1:0;
function buildView(r){
  const checks=buildChecks(r), dims=dimScores(checks);
  const votes=ANALYSTS.map(([id,label,ds])=>{ const a=ds.map(d=>dims[DIMS.indexOf(d)]).filter(x=>x!=null), score=a.length?Math.round(a.reduce((x,y)=>x+y,0)/a.length):null; return {id,label,score,st:stOf(score)}; });
  const have=votes.filter(x=>x.st!=null), v={checks,dims,votes,score:null,act:null,actz:'資料不足',why:''};
  if(have.length<3){ v.why=r?`四位分析師只有 ${have.length} 位拿得到資料，不下結論`:'抓不到行情，不下結論'; return v; }
  v.score=Math.round(have.reduce((a,b)=>a+b.score,0)/have.length);
  const techBad=votes[3].st===-1, L=k=>votes.filter(x=>x.st===k).map(x=>x.label).join('、');
  v.act=v.score>=65&&!techBad?'BUY':v.score<40?'AVOID':'HOLD';
  v.actz={BUY:'偏多',HOLD:'中性',AVOID:'偏空'}[v.act];
  v.why=[L(1)?L(1)+'偏多':'',L(-1)?L(-1)+'偏空':''].filter(Boolean).join('，')||'四位分析師都沒有明顯偏向';
  if(v.score>=65&&techBad) v.why+='；分數夠高但趨勢還沒轉好，先列中性';
  return v;
}
// 策展觀點寫下時的股價區間 vs 現價：差超過 25% 就視為過期，價格類結論不再顯示
function dbStale(d){
  if(!d||d._src!=='db'||!d.real||!d.real.price) return null;
  const n=(String(d.cur).replace(/,/g,'').match(/\d+(\.\d+)?/g)||[]).map(Number); if(!n.length) return null;
  const lo=Math.min(...n), hi=Math.max(...n), p=d.real.price;
  return p>hi*1.25||p<lo*0.75?{was:d.cur,now:d.real.priceStr}:null;
}

// 三率趨勢計算（季比季）
function calcTripleRate(real){
  if(!real) return null;
  const items=[
    {k:'毛利率',cur:real.grossM,prev:real.grossMPrev},
    {k:'營業利益率',cur:real.opM,prev:real.opMPrev},
    {k:'稅後淨利率',cur:real.netM,prev:real.netMPrev}
  ].map(x=>({...x, chg:(x.cur!=null&&x.prev!=null)?x.cur-x.prev:null})).filter(x=>x.chg!=null);
  if(!items.length) return null;
  return {items,rising:items.filter(x=>x.chg>=0.1).length,falling:items.filter(x=>x.chg<=-0.1).length};
}
// DDM 股利折現模型
function calcDDM(real){
  if(!real||!real.divHist||real.divHist.length<2) return null;
  const thisY=String(new Date().getFullYear()), h=real.divHist.filter((x,i,a)=>x.y!==thisY||i===0||x.cash>=a[i-1].cash*0.95); // 今年還沒發完就不列入
  if(h.length<2) return null;
  const d0=h[0].cash, dN=h[h.length-1].cash; if(!d0||!(dN>0)) return null;
  const g=Math.min(Math.max(Math.pow(dN/d0,1/(h.length-1))-1,-0.02),0.07), req=0.09, D1=dN*(1+g);
  return {intrinsic:+(D1/(req-g)).toFixed(1),g:+(g*100).toFixed(1),req:9,D1:+D1.toFixed(2),n:h.length};
}
// 以近一年本益比區間換算價格（EPS 用同日收盤 ÷ 本益比回推，假設不變）
function calcPeBand(r){
  if(!r||!r.perBand||!r.per||!r.price) return null;
  const eps=r.ttmEps||r.price/r.per; return {eps,...Object.fromEntries(Object.entries(r.perBand).map(([k,pe])=>[k,{pe,price:eps*pe,chg:(eps*pe/r.price-1)*100}]))};
}

// ─── TAB CONTENTS ────────────────────────────────────────
const NO=(t)=>`<p class="c-mute">${t}</p>`;
const H=(t,src='')=>`<h2 class="h mb-2">${t}${src}</h2>`;
const chartBox=(id,h)=>`<div style="position:relative;height:${h}px;width:100%"><canvas id="${id}"></canvas></div>`;
function viewSrc(d){ return d._src==='ai'?srcBadge('ai'):`<span class="src">人工觀點，${DB_DATE.slice(0,7).replace('-','/')} 編修</span>`; }
function hasNarr(d){ return d._src==='ai'||d._src==='db'; }
function staleNote(d){ const s=dbStale(d); return s?`<p class="mb-3 c-warn">這份觀點寫的時候股價是 ${esc(s.was)}，現在是 ${esc(s.now)}。合理價與目標價已經過期，所以不顯示；下面只留質化內容。</p>`:''; }

function checkTable(checks){
  return checks.length?`<table class="w-full"><tbody>${checks.map(c=>`<tr class="border-b border-slate-100 last:border-0"><td class="py-2 pr-3 whitespace-nowrap">${dot(c.tone)}<span class="ml-2">${c.label}</span></td><td class="py-2 text-xs c-mute hidden sm:table-cell">${esc(c.note)}</td><td class="py-2 pl-3 text-right font-semibold">${esc(c.val)}</td></tr>`).join('')}</tbody></table>`:NO('沒有抓到可檢核的數據');
}
function tabHealth(d){
  const r=d.real, V=d.view, tri=calcTripleRate(r);
  if(!r) return card(`<p>抓不到這個代號的行情，可能是代號有誤、網路中斷，或 FinMind 免費額度用完。<button class="link" onclick="run(curTicker,true)">重新讀取</button></p>`)+(d._src==='db'?card(H('財務觀點',viewSrc(d))+metaRow('營收',d.rev)+metaRow('淨利',d.ni)+metaRow('利潤率',d.margin)+metaRow('負債',d.debt),'mt-4'):'');
  const radar=V.dims.filter(v=>v!=null).length>=3;
  const num=(l,v)=>`<div><span class="text-xs c-mute">${l}</span><p class="text-lg font-semibold ${upCls(v)}">${sgn(v,0)}</p></div>`;
  return `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
    ${card(H('健康檢核',dataBadge(r.finDate||r.asOf))+checkTable(V.checks))}
    <div class="space-y-4">
    ${radar?card(H('面向評分',srcBadge('framework'))+chartBox('cvRadar',250)):''}
    ${tri?card(H('三率變化，較前一季',dataBadge(r.finDate))+`<div class="grid grid-cols-3 gap-3">${tri.items.map(x=>`<div><span class="text-xs c-mute">${x.k}</span><p class="text-xl font-semibold">${x.cur.toFixed(1)}%</p><p class="text-xs ${upCls(Math.abs(x.chg)<0.1?0:x.chg)}">${sgn(x.chg,1)} 個百分點</p></div>`).join('')}</div>`):''}
    </div></div>
    ${r.tech?card(H('日收盤與均線',dataBadge(r.priceDate))+(r.tech.adj?`<p class="text-xs c-mute mb-1">期間內有股票分割或面額變更，之前的股價已還原。</p>`:'')+chartBox('cvTech',300),'mt-4'):''}
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4 items-start">
    ${r.revSeries?card(H('月營收，億元',dataBadge(r.revDate))+chartBox('cvRev',200)):''}
    ${r.inst||r.margin?card(H('法人與融資券',dataBadge((r.inst||{}).lastDate||r.margin.date))+(r.inst?`<div class="grid grid-cols-3 gap-3 mb-2">${num('外資，張',r.inst.fLast)}${num('投信，張',r.inst.tLast)}${num('自營，張',r.inst.dLast)}</div>${chartBox('cvInst',150)}`:'')+(r.margin?`<p class="text-xs mt-2 c-flat">融資 ${r.margin.mBal.toLocaleString()} 張（${sgn(r.margin.mChg,0)}），融券 ${r.margin.sBal.toLocaleString()} 張</p>`:'')):''}
    </div>
    ${hasNarr(d)?card(H('財務觀點',viewSrc(d))+`<p class="mb-2">${d.hsum}</p><div class="grid sm:grid-cols-2 gap-x-8">${metaRow('營收趨勢',d.rev)+metaRow('淨利趨勢',d.ni)+metaRow('利潤率',d.margin)+metaRow('負債',d.debt)}</div>`,'mt-4'):''}`;
}

function tabValuation(d){
  const r=d.real, stale=dbStale(d), ddm=calcDDM(r), band=calcPeBand(r);
  const big=(l,v)=>`<div><span class="text-xs c-mute">${l}</span><p class="text-xl font-semibold">${v}</p></div>`;
  const cur=r&&r.isTW?'NT$':'$';
  return `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
    ${r&&r.per!=null?card(H('本益比在自己的歷史哪裡',dataBadge(r.perDate))+`<div class="grid grid-cols-3 gap-3">${big('本益比',r.per+' 倍')}${big('股價淨值比',r.pbr!=null?r.pbr+' 倍':'—')}${big('殖利率',r.divYield!=null?r.divYield+'%':'—')}</div>
      ${r.perPctile!=null&&r.perBand?`<div style="position:relative;height:8px;margin:22px 0 6px;background:var(--line-2)"><i style="position:absolute;top:-5px;width:3px;height:18px;background:var(--accent);left:calc(${Math.round(r.perPctile)}% - 1px)"></i></div>
      <div class="flex justify-between text-xs c-mute"><span>一年最低 ${r.perBand.min.toFixed(1)}</span><span>中位數 ${r.perBand.mid.toFixed(1)}</span><span>最高 ${r.perBand.max.toFixed(1)}</span></div><p class="mt-2">近一年有 ${Math.round(r.perPctile)}% 的日子比現在便宜。</p>`:''}`):card(H('估值')+NO(r&&!r.isTW?'FinMind 沒有美股的本益比資料。':'這個標的沒有本益比資料，ETF 與虧損公司都是如此。'))}
    ${ddm?card(H('股利折現估值',srcBadge('framework'))+`<div class="grid grid-cols-3 gap-3">${big('推算合理價',cur+ddm.intrinsic.toLocaleString())}${big('最新收盤',r.priceStr)}${big('現價相對合理價',sgn((r.price/ddm.intrinsic-1)*100,0,'%'))}</div><p class="text-xs c-mute mt-2">必要報酬率 ${ddm.req}%，股利年成長 ${ddm.g}%，取自近 ${ddm.n} 年配息。只適合穩定配息的公司，成長股會明顯低估。</p>`):''}
    ${r&&(r.cashYield!=null||r.divHist)?card(H('股利',dataBadge(r.asOf))+`<div class="flex gap-8 flex-wrap">${r.cashYield!=null?big('近 12 月現金殖利率',r.cashYield+'%'):''}${(r.divHist||[]).slice(-4).reverse().map(h=>big(h.y,h.cash+' 元')).join('')}</div>`):''}
    ${hasNarr(d)?card(H('估值觀點',viewSrc(d))+staleNote(d)+(stale?'':`<div class="grid grid-cols-3 gap-3 mb-2">${big('DCF 合理價',d.dcf)}${big('同業本益比',d.ipe)}${big('結論',d.verdz)}</div><p>${d.vsum}</p>`)):''}
  </div>`;
}

function tabGrowth(d){
  const r=d.real, two=(a,b)=>`<div class="grid sm:grid-cols-2 gap-x-8">${a}${b}</div>`;
  const real=r&&r.revSeries?card(H('月營收年增率',dataBadge(r.revDate))+(r.revSeries.yoy.some(v=>v!=null)?chartBox('cvYoY',210):NO('歷史不足一年，算不出年增率'))+`<p class="mt-2">最新單月 <b class="${upCls(r.revYoY)}">${sgn(r.revYoY,1,'%')}</b>，近三月合計 <b class="${upCls(r.revYoY3)}">${sgn(r.revYoY3,1,'%')}</b>。</p>`):card(H('成長數據')+NO(r&&!r.isTW?'FinMind 沒有美股的營收資料。':'這個標的沒有月營收資料。'));
  return real+(hasNarr(d)?card(H('成長觀點',viewSrc(d))+`<p class="mb-2">${d.gsum}</p>`+two(metaRow('目標市場',d.mkt),metaRow('產業年增率',d.rate))+metaRow('技術優勢',d.ai)+two(metaRow('五年展望',d.y5),metaRow('十年展望',d.y10)),'mt-4'):'');
}

function tabDebate(d){
  const V=d.view, li=a=>a.length?`<ul class="space-y-2">${a.map(x=>`<li>${x}</li>`).join('')}</ul>`:NO('沒有');
  const pt=c=>`${c.label} <b>${esc(c.val)}</b><span class="c-mute text-xs">　${esc(c.note)}</span>`;
  const good=V.checks.filter(c=>c.tone==='good'), bad=V.checks.filter(c=>c.tone==='bad'), miss=DIMS.filter((_,i)=>V.dims[i]==null);
  return `<div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
    ${card(H('數據支持看多',srcBadge('framework'))+li(good.map(pt)))}
    ${card(H('數據支持看空',srcBadge('framework'))+li(bad.map(pt)))}
    ${hasNarr(d)?card(H('多方論點',viewSrc(d))+li(d.bull))+card(H('空方論點',viewSrc(d))+li(d.bear)):''}
  </div>${hasNarr(d)&&!dbStale(d)?card(H('平衡看法',viewSrc(d))+`<p>${d.bal}</p>`,'mt-4'):''}${miss.length?`<p class="text-xs c-mute mt-3">沒有資料的面向：${miss.join('、')}</p>`:''}`;
}

function actColor(a){ return a==='BUY'?'var(--good)':a==='AVOID'?'var(--bad)':a==='HOLD'?'var(--warn)':'var(--ink-3)'; }
function tabDecision(d){
  const V=d.view, li=a=>`<ul class="space-y-2">${a.map(x=>`<li>${x}</li>`).join('')}</ul>`;
  const goal=esc(lsGetStr(GOAL_KEY).trim());
  const cnt=k=>{ const c=V.checks.filter(x=>x.dim===k); return c.filter(x=>x.tone==='good').length+' / '+c.length; };   // 顯示通過幾項，避免一項檢核就寫成 100 分
  const bars=DIMS.map((k,i)=>`<div class="grid items-center gap-3 py-1.5" style="grid-template-columns:44px 1fr 52px"><span>${k}</span><div style="height:8px;background:var(--line-2)">${V.dims[i]!=null?`<i style="display:block;height:8px;width:${Math.max(2,V.dims[i])}%;background:var(--accent)"></i>`:''}</div><span class="text-right ${V.dims[i]==null?'c-mute text-xs':'font-semibold'}">${V.dims[i]==null?'沒資料':cnt(k)}</span></div>`).join('');
  return `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
    ${card(H('規則推算的傾向',srcBadge('framework'))+`<p style="font-size:40px;font-weight:600;line-height:1.2;color:${actColor(V.act)}">${V.actz}${V.score!=null?`<span class="text-base c-flat font-normal ml-3">${V.score} 分，滿分 100</span>`:''}</p><p class="mb-3">${V.why}。</p>${bars}<p class="text-xs c-mute mt-3">右側是通過的檢核數。基本面、估值、籌碼、技術面四位分析師等權平均，65 分以上且技術面沒轉弱為偏多，40 分以下為偏空。這是固定規則的整理，不是買賣建議。</p>`)}
    <div class="space-y-4">
    ${goal?card(H('你這次想確認的事')+`<p>${goal}</p>`):''}
    ${d._src==='ai'?card(H('AI 的判斷',srcBadge('ai'))+`<p class="text-lg font-semibold">${esc(d.actz)}</p><p>${d.why}</p>`):''}
    ${hasNarr(d)?card(H('短期與長期',viewSrc(d))+staleNote(d)+(dbStale(d)?'':metaRow('一年內',d.st))+metaRow('五年以上',d.lt))+card(H('催化劑',viewSrc(d))+li(d.cat))+card(H('主要風險',viewSrc(d))+li(d.risk)):''}
    </div></div>`;
}

// ─── 情境分析 ────────────────────────────────────────────
function tabScenario(d){
  const r=d.real, b=calcPeBand(r), stale=dbStale(d), cur=r&&r.isTW?'NT$':'$', p=v=>cur+(v>=100?Math.round(v).toLocaleString():v.toFixed(1));
  const col=(t,big,chg,rows)=>`<div class="sheet"><p class="font-bold">${t}</p><p style="font-size:30px;font-weight:500;line-height:1.3">${big}</p><p class="${upCls(chg)}">${chg==null?'':sgn(chg,0,'%')}</p>${rows}</div>`;
  let html='';
  if(b) html+=H('如果本益比回到近一年的…',srcBadge('framework'))+`<div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      ${col('高檔（第 90 百分位）',p(b.hi.price),b.hi.chg,`<p class="text-xs c-mute">本益比 ${b.hi.pe.toFixed(1)} 倍</p>`)}
      ${col('中位數',p(b.mid.price),b.mid.chg,`<p class="text-xs c-mute">本益比 ${b.mid.pe.toFixed(1)} 倍</p>`)}
      ${col('低檔（第 10 百分位）',p(b.lo.price),b.lo.chg,`<p class="text-xs c-mute">本益比 ${b.lo.pe.toFixed(1)} 倍</p>`)}
    </div><p class="text-xs c-mute mt-2">假設每股盈餘維持 ${b.eps.toFixed(2)} 元不變，只看評價回到歷史位置時的價格。盈餘變動不在這個試算裡。</p>`;
  else if(r&&r.range) html+=H('近一年價格區間',dataBadge(r.asOf))+`<div class="grid grid-cols-1 sm:grid-cols-3 gap-4">${col('最高',p(r.range.hi),(r.range.hi/r.price-1)*100,'')}${col('最新收盤',p(r.price),null,'')}${col('最低',p(r.range.lo),(r.range.lo/r.price-1)*100,'')}</div><p class="text-xs c-mute mt-2">這個標的沒有本益比資料，改列實際走過的價格區間。</p>`;
  else html+=card(NO('沒有足夠的數據可以推算情境。'));
  if(hasNarr(d)&&d.sc&&!stale) html+=`<div class="mt-6">${H('情境觀點',viewSrc(d))}<div class="grid grid-cols-1 md:grid-cols-3 gap-4">${['best','base','worst'].map(k=>{ const s=d.sc[k]; return `<div class="sheet"><p class="font-bold">${s.label}</p><p style="font-size:24px;font-weight:500">${s.target}</p><p class="c-flat">${s.eps}，${s.upside}</p><p class="mt-2">${s.trigger}</p><p class="text-xs c-mute mt-1">${s.note}</p></div>`; }).join('')}</div></div>`;
  else if(hasNarr(d)&&d.sc) html+=card(H('情境觀點',viewSrc(d))+staleNote(d)+metaRow('樂觀的觸發條件',d.sc.best.trigger)+metaRow('悲觀的觸發條件',d.sc.worst.trigger),'mt-4');
  html+=card(H('央行升息兩碼時')+`<div class="grid grid-cols-1 sm:grid-cols-3 gap-x-8 gap-y-3"><p><b>高本益比股</b><br>折現率上升，評價容易被壓縮。</p><p><b>金融股</b><br>存放款利差擴大，壽險的新錢投報率提高。</p><p><b>營建與都更</b><br>建築融資成本上升，開發報酬率下降。</p></div>`,'mt-4');
  return html;
}

// ─── 圖表 ────────────────────────────────────────────────
const killChart=c=>{ if(c) c.destroy(); return null; };
const mkChart=(id,cfg)=>{ const el=document.getElementById(id); if(!el||typeof Chart==='undefined') return null; cfg.options=Object.assign({responsive:true,maintainAspectRatio:false,animation:false},cfg.options); return new Chart(el.getContext('2d'),cfg); };
function drawTech(t){
  techChart=killChart(techChart);
  const L=[['close','收盤','ink',2],['ma20','月線','s1',1.4],['ma60','季線','s2',1.4],['ma120','半年線','s3',1.4],['ma5','5 日','ink-3',1],['ma10','10 日','line',1]];
  techChart=mkChart('cvTech',{type:'line',data:{labels:t.labels.map(fmtDate),datasets:L.map(([k,label,c,w])=>({label,data:t[k],borderColor:cv(c),backgroundColor:cv(c),borderWidth:w,pointRadius:0,hidden:k==='ma5'||k==='ma10'}))},
    options:{interaction:{mode:'index',intersect:false},plugins:{legend:{align:'start'}},scales:{x:{grid:{display:false},ticks:{maxTicksLimit:8,maxRotation:0}},y:{position:'right'}}}});
}
function drawRev(rev){
  revChart=killChart(revChart);
  revChart=mkChart('cvRev',{type:'bar',data:{labels:rev.labels.map(l=>l.slice(2)),datasets:[{label:'月營收，億元',data:rev.values,backgroundColor:rev.values.map((_,i)=>i===rev.values.length-1?cv('accent'):cv('mass-line'))}]},
    options:{plugins:{legend:{display:false}},scales:{x:{grid:{display:false},ticks:{maxRotation:0,maxTicksLimit:6}},y:{position:'right',ticks:{maxTicksLimit:5}}}}});
}
function drawYoY(rev){
  revChart=killChart(revChart);
  revChart=mkChart('cvYoY',{type:'bar',data:{labels:rev.labels.map(l=>l.slice(2)),datasets:[{label:'年增率 %',data:rev.yoy,backgroundColor:rev.yoy.map(v=>cv(v>=0?'up':'down'))}]},
    options:{plugins:{legend:{display:false}},scales:{x:{grid:{display:false},ticks:{maxRotation:0,maxTicksLimit:6}},y:{position:'right',ticks:{maxTicksLimit:5,callback:v=>v+'%'}}}}});
}
function drawInst(inst){
  instChart=killChart(instChart);
  instChart=mkChart('cvInst',{type:'bar',data:{labels:inst.dates.map(fmtDate),datasets:[['外資','foreign','s1'],['投信','trust','s2'],['自營','dealer','s3']].map(([label,k,c])=>({label,data:inst[k],backgroundColor:cv(c)}))},
    options:{plugins:{legend:{align:'start',labels:{boxHeight:8}}},scales:{x:{stacked:true,grid:{display:false},ticks:{maxTicksLimit:6,maxRotation:0}},y:{stacked:true,position:'right',ticks:{maxTicksLimit:4}}}}});
}
function radarCfg(labels,sets){
  return {type:'radar',data:{labels,datasets:sets.map(([label,data,c])=>({label,data,backgroundColor:alpha(cv(c),.16),borderColor:cv(c),pointBackgroundColor:cv(c),pointRadius:3,borderWidth:2}))},
    options:{scales:{r:{min:0,max:100,ticks:{display:false,stepSize:25},grid:{color:cv('line')},angleLines:{color:cv('line')},pointLabels:{font:{size:13},color:cv('ink')}}},plugins:{legend:{display:sets.length>1}}}};
}
function drawRadar(d){
  radarChart=killChart(radarChart);
  const idx=DIMS.map((_,i)=>i).filter(i=>d.view.dims[i]!=null); if(idx.length<3) return;
  radarChart=mkChart('cvRadar',radarCfg(idx.map(i=>DIMS[i]),[[d.co||'標的',idx.map(i=>d.view.dims[i]),'s1']]));
}

function renderTabContent(d,i){
  const fns=[tabHealth,tabValuation,tabGrowth,tabDebate,tabDecision,tabScenario];
  document.getElementById('tabContent').innerHTML=`<div class="fade-in">${fns[i](d)}</div>`;
  const r=d.real; if(!r) return;
  if(i===0){ if(r.tech) drawTech(r.tech); if(r.revSeries) drawRev(r.revSeries); if(r.inst) drawInst(r.inst); drawRadar(d); }
  if(i===2&&r.revSeries) drawYoY(r.revSeries);
}

let curTicker='';
// 收盤 + 月線走勢（首頁清單與個股頁首共用）
function sparkSVG(closes,ma,w=600,h=150){
  const v=closes.filter(Number.isFinite); if(v.length<2) return '';
  const all=v.concat((ma||[]).filter(Number.isFinite)), lo=Math.min(...all), hi=Math.max(...all), X=i=>i/(closes.length-1)*w, Y=x=>h-4-(x-lo)/((hi-lo)||1)*(h-8);
  const path=a=>a.map((x,i)=>Number.isFinite(x)?`${X(i).toFixed(1)},${Y(x).toFixed(1)}`:'').filter(Boolean).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="近 ${closes.length} 個交易日收盤走勢"><polygon points="0,${h} ${path(closes)} ${w},${h}" fill="var(--accent)" opacity=".09"/>${ma?`<polyline points="${path(ma)}" fill="none" stroke="var(--ink-3)" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`:''}<polyline points="${path(closes)}" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
function renderHero(){
  const d=curData; if(!d) return; const r=d.real, V=d.view, st=(l,v,c)=>`<div><span>${l}</span><b class="${c||''}">${v}</b></div>`;
  const held=PF.holdings.some(h=>h.ticker===curTicker);
  document.getElementById('hero').innerHTML=`<div class="hero">
    <div><h1>${esc(d.co||curTicker)}</h1><p class="c-flat">${esc(curTicker)}${r&&r.industry?'　'+esc(r.industry):''}</p>
      ${r?`<p class="price">${esc(r.price.toLocaleString())}</p><p class="${upCls(r.change)}" style="font-size:18px;font-weight:500">${sgn(r.change,2)}　${sgn(r.changePct,2,'%')}</p><p class="src">${r.live?`<i class="live-dot"></i>${esc(liveClock(r.live))} 盤中`:esc(r.asOf)+' 收盤'}，${r.isTW?'新台幣':'美元'}</p>`:'<p class="c-warn mt-3">抓不到行情</p>'}
      <div class="flex gap-2 mt-3 no-print">${held?'':`<button class="btn" onclick="pfQuickAdd('${esc(curTicker)}')">加入持股</button>`}<button class="btn" aria-pressed="${watchGet().includes(curTicker)}" onclick="watchToggle('${esc(curTicker)}')">${watchGet().includes(curTicker)?'移出觀察':'加入觀察'}</button></div></div>
    <div>${r&&r.tech?`<div style="height:100%;min-height:150px;display:flex;flex-direction:column">${sparkSVG(r.tech.close,r.tech.ma20).replace('class="spark"','class="spark" style="height:auto;flex:1;min-height:130px"')}<p class="src mt-1">近 ${r.tech.close.length} 個交易日，虛線為月線</p></div>`:''}</div></div>
    ${r?`<div class="stats">${st('本益比',r.per!=null?r.per+' 倍':'—')}${st('殖利率',(r.divYield??r.cashYield)!=null?(r.divYield??r.cashYield).toFixed(2)+'%':'—')}${st('月營收年增',sgn(r.revYoY,1,'%'),upCls(r.revYoY))}${st('規則推算',`<span style="display:inline;font-size:inherit;color:${actColor(V.act)}">${isETF(curTicker)&&!V.act?'不評分':V.actz}${V.score!=null?' '+V.score:''}</span>`)}</div>`:''}
    <input class="goal no-print" id="goalInp" value="${esc(lsGetStr(GOAL_KEY))}" placeholder="這次想確認什麼？先寫下來，看完再對照" aria-label="分析目標" onchange="goalSave(this.value)">`;
  renderCouncil();
}
function renderResults(ticker,d){
  curData=d; curTab=0; curTicker=pfNorm(ticker);
  d.view=buildView(d.real);
  document.getElementById('tabBar').innerHTML=TABS.map((t,i)=>`<button class="tab-btn${i===0?' on':''}" role="tab" aria-selected="${i===0}" onclick="switchTab(${i})">${t.label}</button>`).join('');
  if(appMode==='stock'){ setMode('stock'); renderTabContent(d,0); }
}

// ─── CLAUDE AI（質化六層，以真實數字為依據）──────────────
async function callAI(ticker,today,real){
  const ctx = real ? `已知即時數據（請以此為準）：股價=${real.priceStr}；P/E=${real.per}；P/B=${real.pbr}；殖利率=${real.divYield}%；月營收年增=${real.revYoY!=null?real.revYoY.toFixed(1)+'%':'NA'}；最新季毛利率=${real.grossM!=null?real.grossM.toFixed(1)+'%':'NA'}；EPS=${real.eps}` : '無即時數據，請以你的知識分析。';
  const raw=await callClaude(`你是頂尖機構投資分析師。今天是${today}。嚴格只回傳一個 JSON 物件（不要 markdown、不要任何多餘文字），所有欄位皆為「扁平」結構，鍵名與型別必須完全如下：
{"co":"公司中文名","score":整數0-100,"trend":"S或W","rev":"5年營收趨勢","ni":"淨利趨勢","fcf":"FCF狀況","margin":"利潤率趨勢","debt":"債務水平","hsum":"財務總結30字內","pe":"目前P/E","ipe":"同業P/E","dcf":"DCF合理價含單位","cur":"當前股價含單位","verd":"U或O或F","verdz":"低估或高估或合理","vsum":"估值總結","mkt":"目標市場規模","rate":"產業增長率","ai":"AI技術優勢","y5":"5年展望","y10":"10年展望","gsum":"成長總結","bull":["多頭1","多頭2","多頭3"],"bear":["空頭1","空頭2","空頭3"],"bal":"平衡結論","act":"BUY或HOLD或AVOID","actz":"買入或持有或避開","st":"短期展望","lt":"長期展望","cat":["催化劑1","催化劑2","催化劑3"],"risk":["風險1","風險2","風險3"],"why":"建議理由25字內","sc":{"best":{"label":"樂觀","color":"emerald","trigger":"觸發條件","eps":"EPS預估","target":"目標價","upside":"上行幅度","note":"說明"},"base":{"label":"基準","color":"blue","trigger":"觸發條件","eps":"EPS預估","target":"目標價","upside":"上行幅度","note":"說明"},"worst":{"label":"悲觀","color":"red","trigger":"觸發條件","eps":"EPS預估","target":"目標價","upside":"下行幅度","note":"說明"}}}`,
    `分析股票：${ticker}。${ctx}`, 8000);
  let obj;
  try{ obj=JSON.parse(raw.replace(/```json|```/g,'').trim()); }catch(e){ throw new Error('AI 回傳的 JSON 格式無效'); }
  return sanitizeAI(obj);
}
// AI 回應關卡：剝除 HTML 特殊字元 + 列舉欄位白名單 + 數值夾限（AI 文字會直接進 innerHTML / class 名稱）
function sanitizeAI(o){
  o=cleanDeep(o);
  if(!o||typeof o!=='object'||Array.isArray(o)) throw new Error('AI 回傳格式錯誤');
  const pick=(v,ok,def)=>ok.includes(v)?v:def;
  o.score=Math.max(0,Math.min(100,Math.round(+o.score)||50));
  o.trend=pick(o.trend,['S','W'],'W');
  o.verd=pick(o.verd,['U','O','F'],'F');
  o.act=pick(o.act,['BUY','HOLD','AVOID'],'HOLD');
  ['bull','bear','cat','risk'].forEach(k=>{ o[k]=(Array.isArray(o[k])?o[k]:[]).filter(x=>typeof x==='string').slice(0,8); });
  const scDef={best:['樂觀','emerald'],base:['基準','blue'],worst:['悲觀','red']};
  if(o.sc&&typeof o.sc==='object'){
    const sc={};
    Object.keys(scDef).forEach(k=>{ const v=o.sc[k]; if(v&&typeof v==='object') sc[k]={...v,label:typeof v.label==='string'?v.label:scDef[k][0],color:pick(v.color,['emerald','blue','red','amber'],scDef[k][1])}; });
    o.sc=Object.keys(sc).length===3?sc:null;
  } else o.sc=null;
  return o;
}

// ─── 載入狀態 ─────────────────────────────────────────────
function setStatus(text){ const t=document.getElementById('term'); if(t) t.textContent=text; } // textContent，安全

// ─── MAIN RUN ────────────────────────────────────────────
// 不加人工等待：資料到就顯示，快取命中瞬間呈現
async function run(t,force){
  const ticker=pfNorm(t||curTicker); if(!ticker) return;
  const useAI=isAIReady()&&!DB[ticker], cacheKey=ticker+(useAI?'|ai':'');
  curTicker=ticker; addRecent(ticker);
  const my=++runSeq, alive=()=>my===runSeq, hit=cache[cacheKey];   // 連點不同標的時只採用最後一次
  if(!force&&hit&&hit.real&&Date.now()-hit._at<10*60*1000) return finish(ticker,hit);
  setStatus(`讀取 ${symName(ticker)||ticker} 的行情與財報`);
  document.getElementById('loader').classList.remove('hidden');
  let d={_src:'rule',co:symName(ticker)||ticker};
  try{
    const real=await fetchReal(ticker).catch(()=>null);
    if(!alive()) return;
    if(DB[ticker]) d={...JSON.parse(JSON.stringify(DB[ticker])),_src:'db'};
    else if(useAI){
      setStatus('Claude 正在寫質化分析，約 10 到 30 秒');
      try{ d={...await callAI(ticker,todayStr(),real),_src:'ai'}; }catch(e){ toast('AI 分析沒有完成，先顯示數據與規則：'+(e.message||'未知錯誤'),'warn'); }
      if(!alive()) return;
    }
    d.real=real; if(real&&real.name) d.co=real.name;
    d._at=Date.now(); cache[cacheKey]=d;
    finish(ticker,d);
  }finally{ if(alive()) document.getElementById('loader').classList.add('hidden'); }
}
let runSeq=0;
function finish(ticker,d){
  document.getElementById('loader').classList.add('hidden');
  renderResults(ticker,d);
  const miss=pfMissing(pfCompute()).map(r=>r.t); if(miss.length) pfRefresh(miss).then(()=>{ if(appMode==='stock') renderCouncil(); });   // 占比要全部持股都有報價才準
  if(d.real&&d.view.act) logDecision(ticker,d); // 只記錄由真實數據推算的結論
}
