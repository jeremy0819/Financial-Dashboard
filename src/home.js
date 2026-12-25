// ─── home.js ─────────────────────────────────────────────
// 總覽：把投資組合畫成一座可以轉動的量體模型，旁邊放今天的行情、待處理事項與新聞
//   高度 = 占總資產比重；限高面 = 單一持股紀律上限；顏色 = 今日漲跌 / 總損益 / 紀律狀態
//   軸測投影（平行投影），遠近不影響高度，所以高低可以直接比較
// 依賴：core.js、analysis.js、portfolio.js（pfCompute, pfRefresh）、alerts.js、market.js
// 不使用 3D 函式庫：canvas 2D 自己投影與排序，不需要額外的外部腳本
// ─────────────────────────────────────────────────────────

// 沒有持股時的示範組合（比重是虛構的，行情是真的）
const HM_DEMO=[['2330.TW','台積電','core',.22],['0050.TW','元大台灣50','core',.18],['2881.TW','富邦金','core',.12],['1216.TW','統一','core',.10],['2379.TW','瑞昱','core',.06],
  ['2454.TW','聯發科','satellite',.065],['3017.TW','奇鋐','satellite',.045],['3661.TW','世芯-KY','satellite',.04],['2327.TW','國巨','satellite',.03]].map(([t,name,track,w])=>({t,name,track,w}));
const HM_DEMO_CASH=.14;
const HM={yaw:.62,pitch:.56,color:'day',sel:null,hover:null,grow:0,hits:[],boxes:[],ro:null,raf:0,news:new Map(),loading:false};
const hmCap=k=>k==='satellite'?THRESHOLDS.SAT_POSITION_MAX/100:THRESHOLDS.SINGLE_STOCK_MAX/100;
const hmReduced=()=>window.matchMedia&&matchMedia('(prefers-reduced-motion:reduce)').matches;

// ─── 資料模型 ─────────────────────────────────────────────
function hmModel(){
  const demo=!PF.holdings.some(h=>h.shares>0), c=pfCompute();
  let items,cash,waiting=0;
  if(demo){ cash=HM_DEMO_CASH; items=HM_DEMO.map(d=>{ const q=pfPrices[d.t]||{}; return {...d,price:q.price??null,chg:q.chg??null,chgPct:q.chgPct??null,maDist:q.maDist??null,date:q.date||null,plPct:null,pl:null,value:null}; }); }
  else { const g=c.gross||1, held=c.rows.filter(r=>r.shares>0&&r.t); waiting=held.filter(r=>r.value==null).length; cash=c.byTrack.defense/g;
    const m=new Map(); held.filter(r=>r.value!=null&&r.track!=='defense').forEach(r=>{ const o=m.get(r.t+r.track); if(o){ o.value+=r.value; o.w=o.value/g; o.pl=(o.pl||0)+(r.pl||0); } else m.set(r.t+r.track,{...r,w:r.value/g}); });
    cash=c.cash/g+held.filter(r=>r.track==='defense'&&r.value!=null).reduce((s,r)=>s+r.value/g,0); items=[...m.values()]; }
  items.forEach(i=>{ i.over=i.w>hmCap(i.track); i.stop=i.track==='satellite'&&stopLossLight(i.maDist).signal==='red'; i.near=i.track==='satellite'&&stopLossLight(i.maDist).signal==='yellow'; });
  items.sort((a,b)=>b.w-a.w);
  return {demo,items,cash,c,waiting,date:items.map(i=>i.date).filter(Boolean).sort().pop()||null};
}

// 今天要注意：依嚴重度排序，每一條都能點進去處理
function hmTodos(M){
  const out=[], add=(tone,b,s,go)=>out.push({tone,b,s,go}), P=x=>(x*100).toFixed(1)+'%', sel=t=>`hmSelect('${esc(t)}')`;
  M.items.filter(i=>i.stop).forEach(i=>add('bad',`${i.name} 跌破月線 ${Math.abs(i.maDist).toFixed(1)}%`,'衛星倉紀律：分批出場',sel(i.t)));
  if(!M.demo) getAlerts().filter(alertHit).forEach(a=>add('bad',`${symName(a.ticker)||a.ticker} ${a.type==='above'?'漲到':'跌到'}你設的 ${a.targetPrice.toLocaleString()}`,`收盤 ${pfPrices[a.ticker].price.toLocaleString()}`,`quickRun('${esc(a.ticker)}')`));
  M.items.filter(i=>i.over).forEach(i=>add('warn',`${i.name} 占 ${P(i.w)}，超過 ${P(hmCap(i.track)).replace('.0','')} 上限`,'模型裡穿出限高面的部分',sel(i.t)));
  M.items.filter(i=>Math.abs(i.chgPct||0)>=5).forEach(i=>add('warn',`${i.name} 單日 ${sgn(i.chgPct,1,'%')}`,'看看發生什麼事',sel(i.t)));
  if((M.items.length||M.cash)&&M.cash<.15) add('warn',`現金 ${P(M.cash)}，低於 15%`,'市場修正時能動用的錢偏少',"navTo('portfolio/holdings')");
  if(!M.demo&&!getNWData().some(s=>s.ym===nwYm()&&nwAssets(s)>0)) add('na','這個月的淨資產還沒記','大約一分鐘',"setMode('networth')");
  const T=mktTempData&&calcMktTemp(mktTempData); if(T&&T.score>=70) add('warn',`台股溫度 ${T.score}，偏熱`,T.level.advice,"setMode('market')");
  return out;
}

// ─── 版面 ────────────────────────────────────────────────
function renderHome(){
  const el=document.getElementById('homePanel');
  if(!document.getElementById('scene')){
    el.innerHTML=`<div class="ribbon" id="hmRibbon" aria-label="最新行情"></div>
      <div class="home"><section class="stage" aria-label="投資組合模型">
        <canvas id="scene" tabindex="0" role="img"></canvas>
        <div class="stage-top"><div class="total" id="hmTotal"></div><div class="seg" id="hmSeg" role="group" aria-label="模型顏色代表"></div></div>
        <div class="stage-bot"><div class="key" id="hmKey"></div><span class="hidden sm:inline">拖曳旋轉，點建物看細節</span></div>
      </section><aside class="side" id="hmSide" aria-live="polite"></aside></div>`;
    hmBind();
  }
  hmPalette(); hmUpdate(); hmRibbon();
  if(!HM.grow) hmGrow();
  hmLoad();
}
async function hmLoad(){
  if(HM.loading) return; HM.loading=true;
  const M=hmModel(), list=(M.demo?HM_DEMO.map(d=>d.t):PF.holdings.filter(h=>h.shares>0).map(h=>h.ticker)), late=()=>{ if(appMode==='home') hmUpdate(); };
  try{
    await Promise.all([ pfRefresh(list).then(()=>{ late(); checkAlerts(); }),
      fetchMarketIndicators().catch(()=>null).then(()=>{ if(appMode==='home'){ hmRibbon(); hmUpdate(); } }), fetchMktData().then(()=>{ if(appMode==='home') hmRibbon(); }) ]);
    await hmNewsLoad(hmModel().items.slice(0,3).map(i=>i.t)); late();
  }finally{ HM.loading=false; if(appMode==='home'){ hmRibbon(); hmUpdate(); } }
}
function hmRibbon(){
  const el=document.getElementById('hmRibbon'); if(!el) return; const m=mktTempData||{}, k=mktCache||{}, T=mktTempData&&calcMktTemp(mktTempData), wait=HM.loading?'…':'—';
  const twd=+(k.fx&&k.fx.rates&&k.fx.rates.TWD), btc=(k.crypto&&k.crypto.bitcoin)||{}, fg=+(k.fg&&k.fg.data&&k.fg.data[0]&&k.fg.data[0].value);
  const it=(l,v,e,c)=>`<button onclick="setMode('market')"><span>${l}</span><b>${v}</b>${e?`<em class="${c||''}">${e}</em>`:''}</button>`;
  el.innerHTML=it('加權指數'+(m.date?' '+esc(fmtDate(m.date)):''),m.taiex?Math.round(m.taiex).toLocaleString():wait,m.taiex?sgn(m.taiexPct,2,'%'):'',upCls(m.taiexPct))
    +it('三大法人買賣超',m.instNet!=null?sgn(m.instNet,0)+' 億':wait,m.instNet5!=null?'五日 '+sgn(m.instNet5,0):'','c-mute')
    +it('台股溫度',T?T.score:wait,T?T.level.label:'','c-flat')
    +it('美元',twd?twd.toFixed(2):wait,twd?'台幣':'','c-mute')
    +it('比特幣',btc.usd?'$'+Math.round(btc.usd).toLocaleString():wait,btc.usd?sgn(+btc.usd_24h_change||+btc.twd_24h_change,1,'%'):'',upCls(+btc.usd_24h_change||+btc.twd_24h_change))
    +it('加密市場情緒',Number.isFinite(fg)?fg:wait,Number.isFinite(fg)?(fg<25?'極度恐懼':fg<45?'恐懼':fg<=55?'中性':fg<=75?'貪婪':'極度貪婪'):'','c-flat');
}
function hmUpdate(){
  const M=HM.M=hmModel(); if(HM.sel&&!M.items.some(i=>i.t===HM.sel)) HM.sel=null;
  const c=M.c, tot=document.getElementById('hmTotal'); if(!tot) return;
  tot.innerHTML=M.demo?`<span>示範組合，比重為虛構</span><b style="font-size:30px;font-weight:700">看懂你的配置</b>`
    :`<span>總資產${M.date?'，'+esc(M.date)+' 收盤':''}</span><b>${Math.round(c.gross).toLocaleString()}</b><em class="${upCls(c.dayPL)}">今日 ${sgn(c.dayPL,0)}　${sgn(c.dayPct,2,'%')}</em>`;
  const miss=M.demo?M.items.filter(i=>i.price==null).length:M.waiting;   // FinMind 限流時會缺幾檔：說清楚缺多少，並給重試
  if(miss) tot.innerHTML+=`<span class="c-warn" style="pointer-events:auto">${HM.loading?`還有 ${miss} 檔在等報價`:`${miss} 檔沒抓到報價${M.demo?'':'，未計入總額'} <button class="link" onclick="hmLoad()">再試一次</button>`}</span>`;
  const seg=[['day','今日'],...(M.items.some(i=>i.plPct!=null)?[['pl','總損益']]:[]),['rule','紀律']]; if(!seg.some(s=>s[0]===HM.color)) HM.color='day';
  document.getElementById('hmSeg').innerHTML=seg.map(([k,l])=>`<button class="${k===HM.color?'on':''}" aria-pressed="${k===HM.color}" onclick="hmColor('${k}')">${l}</button>`).join('');
  const sw=(v,l)=>`<span><i style="background:${v}"></i>${l}</span>`;
  document.getElementById('hmKey').innerHTML=(HM.color==='rule'?sw('var(--good)','符合紀律')+sw('var(--warn)','接近月線或超過上限')+sw('var(--bad)','跌破月線'):sw('var(--up)',HM.color==='day'?'漲':'賺')+sw('var(--down)',HM.color==='day'?'跌':'賠'))+'<span>高度為占總資產比重</span>';
  hmSide(); hmLayout(); hmDraw();
  document.getElementById('scene').setAttribute('aria-label',`${M.demo?'示範組合':'投資組合'}模型：${M.items.map(i=>`${i.name} ${(i.w*100).toFixed(1)}%`).join('、')}、現金 ${(M.cash*100).toFixed(1)}%`);
}
function hmColor(k){ HM.color=k; hmUpdate(); }

// ─── 側欄 ────────────────────────────────────────────────
function hmNewsHTML(rows){ return `<ul class="news">${rows.map(n=>`<li><a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}<small>${n.name?esc(n.name)+'，':''}${esc(n.source)}，${esc(n.when)}</small></a></li>`).join('')}</ul>`; }
function hmSide(){
  const el=document.getElementById('hmSide'), M=HM.M; if(!el) return;
  if(HM.sel){ el.innerHTML=hmDetail(M.items.find(i=>i.t===HM.sel),M); return; }
  const todos=hmTodos(M), news=M.items.slice(0,3).flatMap(i=>(HM.news.get(i.t)||[]).slice(0,2).map(n=>({...n,name:i.name}))).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,5);
  el.innerHTML=(M.demo?`<div><h2>${PF.holdings.length?'清單有了，還差股數':'換成你的持股'}</h2><p class="c-flat" style="margin:0 0 12px">${PF.holdings.length?'填入股數，模型就會改成你的配置。':'現在看到的是示範。填入代號與股數，模型就會變成你的配置，資料只存在這台裝置。'}</p><button class="btn pri" onclick="navTo('portfolio/holdings')">${PF.holdings.length?'去填股數':'輸入持股'}</button></div>`:'')
    +`<section><h2>今天要注意${M.demo?'<span class="src">示範</span>':''}</h2>${todos.length?`<ul class="todo">${todos.slice(0,HM.all?99:5).map(t=>`<li><button onclick="${t.go}">${dot(t.tone)}<span><b>${esc(t.b)}</b><small>${esc(t.s)}</small></span></button></li>`).join('')}</ul>${todos.length>5&&!HM.all?`<button class="link" onclick="HM.all=true;hmSide()">再看 ${todos.length-5} 項</button>`:''}`:'<p class="c-flat" style="margin:0">沒有需要處理的事。</p>'}</section>`
    +`<section><h2>持股<span class="src">占比　今日</span></h2><ul class="rows">${M.items.map(i=>`<li><button data-t="${esc(i.t)}" onclick="hmSelect('${esc(i.t)}')"><b>${esc(i.name||i.t)}</b><span>${(i.w*100).toFixed(1)}%</span><span class="${upCls(i.chgPct)}">${sgn(i.chgPct,2,'%')}</span></button></li>`).join('')}<li><button onclick="navTo('portfolio/holdings')"><b>現金</b><span>${(M.cash*100).toFixed(1)}%</span><span></span></button></li></ul></section>`
    +(news.length?`<section><h2>持股新聞</h2>${hmNewsHTML(news)}</section>`:'')
    +'<p class="src" style="white-space:normal;margin:0">行情為 FinMind 日收盤，非盤中即時。僅供參考，非投資建議</p>';
}
function hmDetail(i,M){
  const q=pfPrices[i.t]||{}, x=HM.extra&&HM.extra.t===i.t?HM.extra:{}, kv=(a,b,c)=>`<div><dt>${a}</dt><dd class="${c||''}">${b}</dd></div>`, news=HM.news.get(i.t), rows=[];
  if(i.stop) rows.push(['bad',`低於月線 ${Math.abs(i.maDist).toFixed(1)}%，衛星倉紀律是分批出場`]); else if(i.near) rows.push(['warn','在月線附近，留意停損']);
  if(i.over) rows.push(['warn',`超過 ${(hmCap(i.track)*100)}% 上限 ${((i.w-hmCap(i.track))*100).toFixed(1)} 個百分點${i.value?'，約 NT$'+Math.round((i.w-hmCap(i.track))*M.c.gross).toLocaleString():''}`]);
  return `<div><button class="link" onclick="hmSelect(null)">回到全部持股</button></div>
    <section><h2 style="margin:0">${esc(i.name||i.t)}<span class="src">${esc(i.t)}　${TRACKS[i.track].label}</span></h2>
      <div class="quote"><b>${i.price!=null?i.price.toLocaleString():'—'}</b><span class="${upCls(i.chg)}">${sgn(i.chg,2)}　${sgn(i.chgPct,2,'%')}</span></div>
      ${q.closes?sparkSVG(q.closes,q.mas,320,72):''}<p class="src" style="margin:4px 0 0">${q.date?esc(q.date)+' 收盤，近 60 個交易日，虛線為月線':''}</p></section>
    ${rows.length?`<ul class="todo">${rows.map(([t,s])=>`<li style="display:grid;grid-template-columns:9px 1fr;gap:10px;align-items:baseline;padding:5px 0">${dot(t)}<span>${esc(s)}</span></li>`).join('')}</ul>`:''}
    <dl class="kv">${kv('占比',(i.w*100).toFixed(1)+'%')}${kv('距月線',sgn(i.maDist,1,'%'),upCls(i.maDist))}${i.value!=null?kv('市值',Math.round(i.value).toLocaleString()):''}${i.plPct!=null?kv('損益',sgn(i.plPct,1,'%'),upCls(i.plPct)):''}${isTWt(i.t)?kv('本益比',x.per?x.per+' 倍':x.done?'—':'…')+kv('外資五日',x.inst!=null?sgn(x.inst,0)+' 張':x.done?'—':'…',upCls(x.inst)):''}</dl>
    <div class="flex gap-2 flex-wrap"><button class="btn pri" onclick="quickRun('${esc(i.t)}')">完整分析</button><button class="btn" onclick="hmAlert('${esc(i.t)}')">設價格警報</button></div>
    ${isTWt(i.t)?`<section><h2>新聞</h2>${!news?'<p class="c-mute" style="margin:0">讀取中</p>':news.length?hmNewsHTML(news.slice(0,6)):'<p class="c-mute" style="margin:0">這幾天沒有相關新聞。</p>'}</section>`:''}
    <p class="src" style="white-space:normal;margin:0">僅供參考，非投資建議</p>`;
}
async function hmSelect(t){
  HM.sel=t||null; hmSide(); hmDraw(); if(!t) return;
  const side=document.getElementById('hmSide'), top=side.getBoundingClientRect().top; if(window.innerWidth<=900&&top>window.innerHeight-300) window.scrollBy({top:top-window.innerHeight+380,behavior:hmReduced()?'auto':'smooth'});
  if(!isTWt(t)) return; const id=t.replace(/\.TWO?$/,'');
  const [per,inst]=await Promise.all([fmGet('TaiwanStockPER',id,daysAgo(12),{silent:true}),fmGet('TaiwanStockInstitutionalInvestorsBuySell',id,daysAgo(12),{silent:true}),hmNewsLoad([t])]);
  const f=inst.filter(r=>r.name==='Foreign_Investor').sort((a,b)=>a.date<b.date?-1:1).slice(-5), p=per.length?+per[per.length-1].PER:0;
  HM.extra={t,done:true,per:p>0?p:null,inst:f.length?Math.round(f.reduce((s,r)=>s+(r.buy-r.sell),0)/1000):null};
  if(HM.sel===t&&appMode==='home') hmSide();
}
function hmAlert(t){ pfActiveTab='holdings'; if(!PF.holdings.length){ pfQuickAdd(t); } else setMode('portfolio'); const e=document.getElementById('alertTicker'); if(e){ e.value=t; e.scrollIntoView({block:'center'}); document.getElementById('alertPrice').focus(); } }

// 新聞：FinMind 一次只給一天，今天不夠就往前找，最多三天；只收 http(s) 連結，排除論壇貼文
async function hmNewsLoad(list){
  await Promise.all(list.filter(isTWt).map(async t=>{
    const had=HM.news.get(t); if(had&&Date.now()-had.at<15*60000) return;
    const id=t.replace(/\.TWO?$/,''), out=[], seen=new Set();
    for(let d=0;d<3&&out.length<3;d++){
      (await fmGet('TaiwanStockNews',id,daysAgo(d),{silent:true})).sort((a,b)=>a.date<b.date?1:-1).forEach(n=>{
        const src=String(n.source||''), title=String(n.title||'').replace(new RegExp('\\s*[-–|｜]\\s*'+src.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s*$'),'').trim(), key=title.slice(0,18);
        if(!/^https?:\/\//.test(n.link||'')||!title||/爆料同學會/.test(n.title)||seen.has(key)||seen.has(n.link)) return; seen.add(key); seen.add(n.link);
        out.push({title,link:n.link,source:src,date:String(n.date),when:String(n.date).slice(5,16).replace('-','/')}); }); }
    out.at=Date.now(); HM.news.set(t,out);
  }));
}

// ─── 3D：量體配置 ─────────────────────────────────────────
// 街廓：核心倉在左，衛星倉在右後，現金在右前；每檔基地同樣是 1×1，所以體積差異只來自高度
function hmLayout(){
  const M=HM.M, G=.55, PAD=.45, S2=1.5, grid=n=>{ const c=Math.max(1,Math.ceil(Math.sqrt(n))); return [c,Math.max(1,Math.ceil(n/c))]; }, len=n=>n+(n-1)*G+PAD*2;
  const dist=[['core',M.items.filter(i=>i.track==='core')],['satellite',M.items.filter(i=>i.track==='satellite')],['defense',[{t:'_cash',name:'現金',track:'defense',w:M.cash}]]].map(([k,list])=>{ const [c,r]=grid(list.length); return {k,list,c,r,w:len(c),d:len(r)}; });
  const [A,B,C]=dist, S=.9, rw=Math.max(B.w,C.w), rd=B.d+S2+C.d, D=Math.max(A.d,rd), W=A.w+S+rw;
  A.x=-W/2; A.z=-A.d/2; B.x=-W/2+A.w+S; B.z=-rd/2; C.x=W/2-C.w; C.z=B.z+B.d+S2;   // 現金最矮，放前排才不會擋住衛星倉
  const top=Math.max(.24,...M.items.map(i=>i.w),M.cash); HM.hs=3.5/top;
  HM.dist=dist; HM.site={w:W+1.5,d:D+1.5}; HM.R=Math.hypot(W+1.5,D+1.5)/2;
  dist.forEach(b=>{ b.boxes=b.list.map((i,n)=>({i,x:b.x+PAD+(n%b.c)*(1+G),z:b.z+PAD+Math.floor(n/b.c)*(1+G),h:Math.max(.03,i.w*HM.hs),n})); });
}
function hmPalette(){ HM.pal=Object.fromEntries(['paper','surface','ink','ink-2','ink-3','line','line-2','accent','good','warn','bad','up','down','mass','mass-line','shadow'].map(k=>[k,cv(k)])); HM.dark=document.documentElement.classList.contains('dark'); }
const hmRGB=h=>{ h=h.replace('#',''); return [0,2,4].map(k=>parseInt(h.slice(k,k+2),16)); };
function hmMix(a,b,t){ const x=hmRGB(a), y=hmRGB(b); return '#'+x.map((v,i)=>Math.round(v+(y[i]-v)*t).toString(16).padStart(2,'0')).join(''); }
function hmTint(i){
  const P=HM.pal; if(i.t==='_cash') return P.mass;
  if(HM.color==='rule') return hmMix(P.mass,i.stop?P.bad:i.over||i.near?P.warn:P.good,.72);
  const v=HM.color==='pl'?i.plPct:i.chgPct, full=HM.color==='pl'?30:5; if(v==null||Math.abs(v)<.005) return P.mass;
  return hmMix(P.mass,v>0?P.up:P.down,.14+.76*Math.pow(Math.min(1,Math.abs(v)/full),.8));
}

// ─── 3D：投影與繪製 ───────────────────────────────────────
function hmGrow(){
  if(hmReduced()){ HM.grow=1; return hmDraw(); }
  const t0=performance.now(), y1=HM.yaw, step=t=>{ const k=Math.min(1,(t-t0)/900), e=1-Math.pow(1-k,3); HM.grow=Math.max(.01,e); HM.yaw=y1-.28*(1-e); hmDraw(); if(k<1) requestAnimationFrame(step); }; requestAnimationFrame(step);
}
function hmDraw(){ cancelAnimationFrame(HM.raf); HM.raf=requestAnimationFrame(hmPaint); }
function hmPaint(){
  const cv0=document.getElementById('scene'); if(!cv0||!HM.M||!HM.dist||appMode!=='home') return;
  const box=cv0.parentElement.getBoundingClientRect(), W=box.width, Hh=box.height, dpr=Math.min(2,window.devicePixelRatio||1); if(!W||!Hh) return;
  if(cv0.width!==Math.round(W*dpr)||cv0.height!==Math.round(Hh*dpr)){ cv0.width=Math.round(W*dpr); cv0.height=Math.round(Hh*dpr); }
  const x=cv0.getContext('2d'), P=HM.pal, small=W<560; x.setTransform(dpr,0,0,dpr,0,0); x.clearRect(0,0,W,Hh);
  const cy=Math.cos(HM.yaw), sy=Math.sin(HM.yaw), sp=Math.sin(HM.pitch), cp=Math.cos(HM.pitch), topPad=small?104:112, botPad=small?48:52;
  const S=Math.min((W-(small?8:60))/(2*HM.R*.97),(Hh-topPad-botPad)/(2*HM.R*sp*.92+3.5*cp*.8)), ox=W/2, used=[], need=S*(2*HM.R*sp*.92+3.5*cp*.8), oy=Hh-botPad-HM.R*sp*S*.92-Math.max(0,Hh-topPad-botPad-need)/2;
  const pr=(a,y,b)=>[ox+S*(a*cy-b*sy), oy+S*((a*sy+b*cy)*sp-y*cp)];
  const poly=(pts,f,s,lw)=>{ x.beginPath(); pts.forEach((p,i)=>i?x.lineTo(p[0],p[1]):x.moveTo(p[0],p[1])); x.closePath(); if(f){ x.fillStyle=f; x.fill(); } if(s){ x.strokeStyle=s; x.lineWidth=lw||1; x.stroke(); } };
  const rect=(a,b,w,d,y)=>[pr(a,y,b),pr(a+w,y,b),pr(a+w,y,b+d),pr(a,y,b+d)];
  const line=(p,q,s,lw,dash)=>{ x.beginPath(); x.setLineDash(dash||[]); x.moveTo(...p); x.lineTo(...q); x.strokeStyle=s; x.lineWidth=lw||1; x.stroke(); x.setLineDash([]); };
  // 基地：方格網 + 建築線
  const s=HM.site, gx=-s.w/2, gz=-s.d/2; poly(rect(gx,gz,s.w,s.d,0),hmMix(P.paper,P.surface,HM.dark?.35:.5),null);
  for(let a=gx;a<=gx+s.w+.001;a+=s.w/Math.round(s.w)) line(pr(a,0,gz),pr(a,0,gz+s.d),P['line-2'],.75); for(let b=gz;b<=gz+s.d+.001;b+=s.d/Math.round(s.d)) line(pr(gx,0,b),pr(gx+s.w,0,b),P['line-2'],.75);
  x.setLineDash([14,4,2,4]); poly(rect(gx,gz,s.w,s.d,0),null,P['ink-3'],1); x.setLineDash([]);
  // 街廓底板 + 沿邊的平面註記
  HM.dist.forEach(b=>{ if(!b.list.length&&b.k!=='defense') return; poly(rect(b.x,b.z,b.w,b.d,0),P.surface,P.line,1); });
  // 日照陰影：一次填滿，重疊處不會變深
  x.beginPath(); const lx=.42, lz=-.3;
  HM.dist.forEach(b=>b.boxes.forEach(k=>{ const h=k.h*HM.grow, q=[[k.x,k.z],[k.x+1,k.z],[k.x+1,k.z+1],[k.x,k.z+1]], pts=hmHull([...q,...q.map(([a,c])=>[a+h*lx,c+h*lz])]).map(([a,c])=>pr(a,0,c)); let ar=0; pts.forEach((p,i)=>{ const n=pts[(i+1)%pts.length]; ar+=p[0]*n[1]-n[0]*p[1]; }); if(ar<0) pts.reverse(); pts.forEach((p,i)=>i?x.lineTo(...p):x.moveTo(...p)); x.closePath(); })); x.fillStyle=P.shadow; x.fill();
  // 街廓名稱畫在地面上，永遠選朝向觀看者的那一邊
  HM.dist.forEach(b=>{ if(!b.list.length) return; const E=[[[b.x,b.z+b.d],[1,0],[0,1],b.w],[[b.x+b.w,b.z+b.d],[0,-1],[1,0],b.d],[[b.x+b.w,b.z],[-1,0],[0,-1],b.w],[[b.x,b.z],[0,1],[-1,0],b.d]];
    const e=E.map(q=>({q,s:q[2][0]*sy+q[2][1]*cy})).sort((m,n)=>n.s-m.s)[0].q, o=pr(e[0][0]+e[2][0]*.12,0,e[0][1]+e[2][1]*.12), u=pr(e[0][0]+e[2][0]*.12+e[1][0],0,e[0][1]+e[2][1]*.12+e[1][1]), v=pr(e[0][0]+e[2][0]*1.12,0,e[0][1]+e[2][1]*1.12);
    const px=S*.36, sum=b.list.reduce((t,i)=>t+i.w,0); x.save(); x.transform((u[0]-o[0])/S,(u[1]-o[1])/S,(v[0]-o[0])/S,(v[1]-o[1])/S,o[0],o[1]); x.font=`700 ${px}px 'Barlow Semi Condensed','Noto Sans TC',sans-serif`; x.textBaseline='top'; x.fillStyle=P['ink-2']; x.fillText(`${b.k==='core'?'核心倉':b.k==='satellite'?'衛星倉':'現金'} ${(sum*100).toFixed(0)}%`,0,0); x.restore(); });
  // 量體：依視線方向決定街廓先後，每個街廓內「限高面以下 → 限高面 → 限高面以上」
  const [A,B,C]=HM.dist, right=cy>0?[B,C]:[C,B], order=sy>0?[A,...right]:[...right,A], labels=[], caps=[]; HM.hits=[];
  const block=(k,y0,y1,tint,hot,hatch)=>{ const X=k.x,Z=k.z, edge=hot?P.ink:HM.dark?hmMix(tint,'#ffffff',.45):hmMix(tint,P.ink,.38), lw=hot?2:1, out=[];
    const f1=cy>0?[[X,Z+1],[X+1,Z+1]]:[[X+1,Z],[X,Z]], f2=sy>0?[[X+1,Z+1],[X+1,Z]]:[[X,Z],[X,Z+1]], wall=([p,q])=>[pr(p[0],y0,p[1]),pr(q[0],y0,q[1]),pr(q[0],y1,q[1]),pr(p[0],y1,p[1])];
    const w1=wall(f1), w2=wall(f2), t=rect(X,Z,1,1,y1); poly(w1,HM.dark?hmMix(tint,'#04142a',.12):tint,edge,lw); poly(w2,HM.dark?hmMix(tint,'#04142a',.36):hmMix(tint,P.ink,.17),edge,lw); if(hatch) [w1,w2].forEach(w=>hmHatch(x,w,P.ink));
    poly(t,HM.dark?hmMix(tint,'#ffffff',.2):hmMix(tint,'#ffffff',.42),edge,lw); return [w1,w2,t]; };
  order.forEach(b=>{ if(!b.list.length) return; const cap=b.k==='defense'?null:hmCap(b.k)*HM.hs, bs=b.boxes.slice().sort((m,n)=>(m.x*sy+m.z*cy)-(n.x*sy+n.z*cy)), sel=k=>k.i.t===HM.sel||k.i.t===HM.hover;
    bs.forEach(k=>{ const h=k.h*HM.grow, y1=cap?Math.min(h,cap):h; HM.hits.push({t:k.i.t,polys:block(k,0,y1,hmTint(k.i),sel(k))}); labels.push({k,p:pr(k.x+.5,h,k.z+.5)}); });
    if(cap&&HM.grow>.98){ const r=rect(b.x,b.z,b.w,b.d,cap); poly(r,alpha(P.accent,HM.dark?.13:.1),null); x.setLineDash([7,4]); poly(r,null,P.accent,1.2); x.setLineDash([]);
      const l=r.slice().sort((m,n)=>m[0]-n[0])[0]; caps.push([l,`上限 ${hmCap(b.k)*100}%`]); }
    else if(b.k==='defense'){ const k=b.boxes[0], y=.15*HM.hs; if(HM.M.cash<.15&&HM.grow>.98){ const t=rect(k.x,k.z,1,1,y); x.setLineDash([4,3]); poly(t,null,P.accent,1.2); t.forEach((p,n)=>line(p,rect(k.x,k.z,1,1,k.h)[n],P.accent,1.2,[4,3])); x.setLineDash([]); labels[labels.length-1].p=pr(k.x+.5,y,k.z+.5); } }
    if(cap) bs.forEach(k=>{ const h=k.h*HM.grow; if(h>cap) HM.hits.push({t:k.i.t,polys:block(k,cap,h,hmTint(k.i),sel(k),true)}); }); });
  // 引線標註：近的優先，重疊就往上讓
  if(HM.grow<.98) return; x.textBaseline='top';
  caps.forEach(([l,t])=>{ const fs=small?11.5:13; x.font=`600 ${fs}px 'Barlow Semi Condensed','Noto Sans TC',sans-serif`; const w=x.measureText(t).width+6, X=Math.max(2,l[0]-w-(small?2:12)), Y=l[1]-fs*.7; if(!small) line([X+w,l[1]],l,P.accent,1.2); x.fillStyle=alpha(P.paper,.86); x.fillRect(X,Y,w,fs*1.35); x.fillStyle=P.accent; x.fillText(t,X+3,Y+1); used.push([X,Y,X+w,Y+fs*1.35]); });
  x.textAlign='center';
  labels.sort((m,n)=>(n.k.i.t===HM.sel)-(m.k.i.t===HM.sel)||n.p[1]-m.p[1]).forEach(({k,p})=>{ const i=k.i, on=i.t===HM.sel||i.t===HM.hover, fs=small?12:13.5, val=i.t==='_cash'?(HM.M.cash<.15?'目標 15%':''):HM.color==='pl'?sgn(i.plPct,1,'%'):HM.color==='rule'?(i.w*100).toFixed(1)+'%':sgn(i.chgPct,1,'%'), name=i.name||i.t;
    x.font=`600 ${fs}px 'Barlow Semi Condensed','Noto Sans TC',sans-serif`; const w=Math.max(x.measureText(name).width,x.measureText(val).width)+8, h=val?fs*2.3:fs*1.25; let y=p[1]-(small?8:12);
    for(let n=0;n<14;n++){ const hit=used.find(r=>p[0]-w/2<r[2]&&p[0]+w/2>r[0]&&y-h<r[3]&&y>r[1]); if(!hit) break; y=hit[1]-2; }
    if(y-h<(small?70:60)&&!on) y=Math.max(y,h+4); used.push([p[0]-w/2,y-h,p[0]+w/2,y]); const cx=Math.min(W-w/2-2,Math.max(w/2+2,p[0])); line(p,[p[0],y],P['ink-3'],1);
    x.fillStyle=alpha(on?P.ink:P.surface,on?1:.86); x.fillRect(cx-w/2,y-h,w,h); x.fillStyle=on?P.paper:P.ink; x.textBaseline='top'; x.fillText(name,cx,y-h+1); if(val){ x.font=`500 ${fs-.5}px 'Barlow Semi Condensed','Noto Sans TC',sans-serif`; const v=HM.color==='pl'?i.plPct:i.chgPct; x.fillStyle=on?P.paper:i.t==='_cash'?P.accent:HM.color==='rule'?P['ink-2']:v>0?P.up:v<0?P.down:P['ink-2']; x.fillText(val,cx,y-h+1+fs*1.12); } });
  x.textAlign='left';
}
function hmHatch(x,w,c){ x.save(); x.beginPath(); w.forEach((p,i)=>i?x.lineTo(...p):x.moveTo(...p)); x.closePath(); x.clip(); const X=w.map(p=>p[0]), Y=w.map(p=>p[1]), a=Math.min(...X), b=Math.max(...X), t=Math.min(...Y), d=Math.max(...Y); x.beginPath(); for(let k=a-(d-t);k<b;k+=6){ x.moveTo(k,d); x.lineTo(k+(d-t),t); } x.strokeStyle=alpha(c,.5); x.lineWidth=1; x.stroke(); x.restore(); }
function hmHull(p){ p=p.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]); const X=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]), half=a=>{ const h=[]; a.forEach(q=>{ while(h.length>1&&X(h[h.length-2],h[h.length-1],q)<=0) h.pop(); h.push(q); }); h.pop(); return h; }; return half(p).concat(half(p.slice().reverse())); }

// ─── 互動：拖曳旋轉、點選、鍵盤 ───────────────────────────
function hmPick(px,py){ const inP=q=>{ let r=false; for(let i=0,j=q.length-1;i<q.length;j=i++){ if((q[i][1]>py)!==(q[j][1]>py)&&px<(q[j][0]-q[i][0])*(py-q[i][1])/(q[j][1]-q[i][1])+q[i][0]) r=!r; } return r; }; for(let i=HM.hits.length-1;i>=0;i--) if(HM.hits[i].polys.some(inP)) return HM.hits[i].t; return null; }
function hmBind(){
  const c=document.getElementById('scene'); let d=null;
  const at=e=>{ const r=c.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]; };
  c.addEventListener('pointerdown',e=>{ d={x:e.clientX,y:e.clientY,yaw:HM.yaw,p:HM.pitch,moved:false,touch:e.pointerType==='touch'}; if(!d.touch) c.setPointerCapture(e.pointerId); });
  c.addEventListener('pointermove',e=>{
    if(d){ const dx=e.clientX-d.x, dy=e.clientY-d.y; if(!d.moved&&Math.hypot(dx,dy)<5) return; d.moved=true; c.classList.add('grabbing'); HM.yaw=d.yaw-dx*.0075; if(!d.touch) HM.pitch=Math.min(1.15,Math.max(.3,d.p+dy*.005)); return hmDraw(); }
    const t=hmPick(...at(e)); if(t!==HM.hover){ HM.hover=t; c.classList.toggle('over',!!t&&t!=='_cash'); hmDraw(); } });
  const end=e=>{ if(d&&!d.moved&&e.type==='pointerup'){ const t=hmPick(...at(e)); if(t==='_cash') navTo('portfolio/holdings'); else if(t!==HM.sel) hmSelect(t); } if(d&&d.touch) HM.hover=null; d=null; c.classList.remove('grabbing'); };
  c.addEventListener('pointerup',end); c.addEventListener('pointercancel',end); c.addEventListener('pointerleave',()=>{ if(!d&&HM.hover){ HM.hover=null; hmDraw(); } });
  c.addEventListener('keydown',e=>{ const k={ArrowLeft:['yaw',.12],ArrowRight:['yaw',-.12],ArrowUp:['pitch',.06],ArrowDown:['pitch',-.06]}[e.key]; if(k){ e.preventDefault(); HM[k[0]]+=k[1]; HM.pitch=Math.min(1.15,Math.max(.3,HM.pitch)); hmDraw(); } else if(e.key==='Escape') hmSelect(null); });
  if(window.ResizeObserver) new ResizeObserver(hmDraw).observe(c.parentElement); else window.addEventListener('resize',hmDraw);
  if(document.fonts&&document.fonts.ready) document.fonts.ready.then(hmDraw);
}
