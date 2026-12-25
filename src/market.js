// ─── market.js ───────────────────────────────────────────
// 市場快報（加密、外匯、恐懼貪婪指數）
// 依賴：core.js（toast）
// ─────────────────────────────────────────────────────────

let mktCache=null, mktCacheTs=0, mktTimerId=null;

function mktFetch(url){
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),10000);
  return fetch(url,{signal:ctrl.signal})
    .then(r=>{ if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .finally(()=>clearTimeout(timer));
}

async function fetchMktData(){
  if(mktCache&&Date.now()-mktCacheTs<60000) return mktCache;
  try{
    // allSettled：單一來源失敗不會讓整個面板空白
    const rs=await Promise.allSettled([
      mktFetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=twd,usd&include_24hr_change=true'),
      mktFetch('https://open.er-api.com/v6/latest/USD'),
      mktFetch('https://api.alternative.me/fng/')
    ]);
    const val=r=>(r.status==='fulfilled'&&r.value&&typeof r.value==='object')?r.value:{};
    const [crypto,fx,fg]=rs.map(val);
    if(rs.every(r=>r.status==='rejected')) return null;
    mktCache={crypto,fx,fg}; mktCacheTs=Date.now();
    return mktCache;
  }catch(e){ return null; }
}

async function renderMarket(force){
  if(mktTimerId){ clearInterval(mktTimerId); mktTimerId=null; }
  if(force) mktCache=null;
  const panel=document.getElementById('marketPanel');
  if(!document.getElementById('mktTw')) panel.innerHTML=`<div id="mktTw">${card(NO('讀取台股數據'))}</div><div id="mktBody" class="mt-6"></div><p class="foot">台股：FinMind 日收盤。匯率、加密貨幣、情緒：open.er-api.com、CoinGecko、Alternative.me。僅供參考，非投資建議</p>`;
  const tw=fetchMarketIndicators().then(renderTemp).catch(e=>{ const el=document.getElementById('mktTw'); if(el) el.innerHTML=card(`<p>台股數據沒抓到：${esc(e.message)} <button class="link" onclick="renderMarket(true)">再試一次</button></p>`); });
  const data=await fetchMktData(); renderIntl(data); await tw;
  if(appMode==='market'&&!mktTimerId) mktTimerId=setInterval(()=>{ if(document.hidden) return; mktCache=null; fetchMktData().then(renderIntl); },60000); // 只有即時報價每分鐘更新
}
function renderTemp(ind){
  const el=document.getElementById('mktTw'); if(!el) return; const T=calcMktTemp(ind);
  const st=(l,v,s,c)=>`<div><span>${l}</span><b class="${c||''}">${v}</b><span>${s||'&nbsp;'}</span></div>`;
  el.innerHTML=`<div class="stats" style="margin:0 0 20px;border-top:0">
    ${st('加權指數',ind.taiex?ind.taiex.toLocaleString(undefined,{maximumFractionDigits:0}):'—',`<span class="${upCls(ind.taiexPct)}" style="display:inline;font-size:14px">${sgn(ind.taiexChg,0)}　${sgn(ind.taiexPct,2,'%')}</span>`)}
    ${st('三大法人',sgn(ind.instNet,0,' 億'),'五日合計 '+sgn(ind.instNet5,0,' 億'),upCls(ind.instNet))}
    ${st('外資',sgn(ind.foreignNet,0,' 億'),ind.instDate?esc(ind.instDate):'',upCls(ind.foreignNet))}
    ${st('融資 20 日變化',sgn(ind.marginChg20,1,'%'),'上市融資金額')}</div>
  ${T?card(`<div class="grid gap-6 items-center" style="grid-template-columns:minmax(0,1fr)"><div>${H('台股溫度計',srcBadge('framework',ind.date))}
    <p style="font-size:44px;font-weight:500;line-height:1.1">${T.score}<span class="text-lg ml-3 font-semibold" style="color:var(--${T.level.v})">${T.level.label}</span></p>
    <div style="position:relative;height:10px;margin:16px 0 6px;background:linear-gradient(90deg,var(--accent),var(--line-2) 50%,var(--bad))"><i style="position:absolute;top:-5px;height:20px;width:3px;background:var(--ink);left:calc(${T.score}% - 1px)"></i></div>
    <div class="flex justify-between text-xs c-mute"><span>0 冷</span><span>50</span><span>100 熱</span></div><p class="mt-2">${T.level.advice}</p>${T.factors.length<3?`<p class="text-xs c-warn mt-1">有 ${3-T.factors.length} 項沒抓到，分數只用下面 ${T.factors.length} 項計算。</p>`:''}</div>
    <table class="tbl">${T.factors.map(f=>`<tr><td>${f.label}</td><td class="n font-semibold">${f.val}</td><td class="n c-mute" style="width:90px">${f.s?sgn(f.s,0)+' 分':'中性'}</td></tr>`).join('')}</table></div>`):''}`;
}
function renderIntl(data){
  const el=document.getElementById('mktBody'); if(!el) return;
  if(!data){ el.innerHTML=card('<p>匯率與加密貨幣暫時連不上。<button class="link" onclick="renderMarket(true)">再試一次</button></p>'); return; }
  const {crypto,fx,fg}=data, R=fx.rates||{}, row=(a,b,c)=>`<tr><td>${a}</td><td class="n font-semibold">${b}</td><td class="n" style="width:90px">${c}</td></tr>`.replace(/<td class="n" style="width:90px">undefined<\/td>/,'');
  const rate=(v,d)=>Number.isFinite(v)?v.toFixed(d):'—', fgv=Number(fg.data?.[0]?.value), zh={'Extreme Fear':'極度恐懼',Fear:'恐懼',Neutral:'中性',Greed:'貪婪','Extreme Greed':'極度貪婪'};
  el.innerHTML=`<div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
    ${card(H('匯率','<span class="src">每日更新</span>')+`<table class="tbl">${row('美元 / 台幣',rate(R.TWD,2))+row('日圓 / 台幣',rate(R.TWD/R.JPY,4))+row('人民幣 / 台幣',rate(R.TWD/R.CNY,3))+row('歐元 / 美元',rate(1/R.EUR,4))}</table>`)}
    ${card(H('加密貨幣','<span class="src">24 小時漲跌，每分鐘更新</span>')+`<table class="tbl">${[['比特幣','bitcoin'],['以太幣','ethereum'],['Solana','solana']].map(([n,k])=>{ const c=crypto[k]||{}, ch=+c.twd_24h_change; return row(n+(Number.isFinite(+c.usd)?` <span class="c-mute text-xs">US$${(+c.usd).toLocaleString()}</span>`:''),Number.isFinite(+c.twd)?'NT$'+Math.round(c.twd).toLocaleString():'—',Number.isFinite(ch)?`<span class="${upCls(ch)}">${sgn(ch,2,'%')}</span>`:''); }).join('')}</table>${Number.isFinite(fgv)?`<p class="mt-3">加密恐懼貪婪指數 <b>${fgv}</b>，${esc(zh[fg.data[0].value_classification]||fg.data[0].value_classification||'')}</p>`:''}`)}</div>`;
}
