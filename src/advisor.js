// ─── advisor.js ──────────────────────────────────────────
// 資產顧問：更新持股 → 立刻重算 → 一份結合最新行情的報告
//   報告：結論 → 更新前後對照 → 最新趨勢對你的影響 → 資產配置 → 風險來源 → 空頭階梯與三燈號 → 逐檔建議 → 新聞
//   全部是固定規則與真實報價算出來的；缺任何一檔報價就不給占比與買賣數量
//   資料只存本機：持股在 PF_KEY，每天一筆報告摘要在 RP_KEY（供下次比較）
// 依賴：core / live / analysis / portfolio / experts；產業分布 hmIndustry 來自 home.js
// ─────────────────────────────────────────────────────────
const RP_KEY='kaku_report_v1', RP_MAX=90;
const ADV={side:'',track:'',loading:false,again:false,open:false,plan:false,before:null,undo:null,done:'',ai:'',aiErr:'',aiBusy:false};
const advOn=()=>appMode==='portfolio'&&pfActiveTab==='advisor';

// ─── 報告摘要：存每天最後一次，供前後對照 ──────────────────
function advSnap(c){
  const g=c.gross||1, R=v=>+((v||0)/g*100).toFixed(1), sh={}; c.rows.forEach(r=>{ if(r.t&&r.shares>0) sh[r.t]=(sh[r.t]||0)+r.shares; });
  const one=c.rows.filter(r=>r.value!=null&&posCap(r)).sort((a,b)=>b.value-a.value)[0], L=v=>+((v||0)/cashSplit(c).base*100).toFixed(1);
  return {v:2,date:twNow().date,gross:Math.round(c.gross),cash:Math.round(c.cash),core:L(c.byTrack.core),sea:L(c.byTrack.overseas),sat:L(c.byTrack.satellite),def:L(c.byTrack.defense),ts:R(c.tsmc.direct+c.tsmc.via),pass:pfRules(c).filter(r=>r.pass).length,top:one?R(one.value):0,sh};
}
function rpGet(){
  const n=v=>Number.isFinite(+v)?+v:0; return lsGet(RP_KEY,[]).filter(x=>x&&typeof x==='object'&&/^\d{4}-\d\d-\d\d$/.test(x.date)&&x.sh&&typeof x.sh==='object')
    .map(x=>({v:x.v===2?2:1,date:x.date,...Object.fromEntries(['gross','cash','core','sea','sat','def','ts','pass','top'].map(k=>[k,n(x[k])])),sh:Object.fromEntries(Object.entries(x.sh).map(([k,v])=>[pfNorm(k),n(v)]))})).sort((a,b)=>a.date<b.date?-1:1);
}
function rpSave(c){ if(!c.total||pfMissing(c).length) return; const s=advSnap(c); try{ localStorage.setItem(RP_KEY,JSON.stringify([...rpGet().filter(x=>x.date!==s.date),s].slice(-RP_MAX))); }catch(e){} }
// 第一次修改持股之前先記下原樣；報價不齊時占比不準，不拿來比
// 直接改表格之後，舊的「復原」會蓋掉新修改，所以一併作廢
function advMark(){ ADV.undo=null; ADV.done=''; const d=document.getElementById('advDone'); if(d) d.remove();
  const day=twNow().date; if(ADV.before&&ADV.before.date===day) return; const c=pfCompute(); ADV.before=!heldList().length?{date:day,skip:true}:c.total&&!pfMissing(c).length?advSnap(c):null; }   // 從零開始建檔時沒有「更新前」可比

// ─── 記一筆買賣 ───────────────────────────────────────────
// 三種登記方式：已持有（設定股數與平均成本，不動現金）、買進、賣出
const ADV_SIDE={own:['已持有','平均成本','可留空'],buy:['買進','成交價','留空用現價'],sell:['賣出','成交價','留空用現價']}, ADV_TRACK={core:'核心倉，長期持有',overseas:'海外倉，美股與全球 ETF',satellite:'衛星倉，短線操作',defense:'防禦倉，高股息與低波動'};
const advCode=t=>t.replace(/\.TWO?$/,''), advSideNow=()=>ADV.side||(heldList().length?'buy':'own');
function advSide(k){
  ADV.side=ADV_SIDE[k]&&Object.keys(ADV_SIDE).includes(k)?k:'buy'; document.querySelectorAll('#advSide button').forEach(b=>{ const on=b.dataset.k===ADV.side; b.classList.toggle('on',on); b.setAttribute('aria-pressed',on); });
  const $=id=>document.getElementById(id); $('advPl').textContent=ADV_SIDE[ADV.side][1]; $('advP').placeholder=ADV_SIDE[ADV.side][2]; $('advKw').classList.toggle('off',ADV.side==='sell'); $('advSync').classList.toggle('off',ADV.side==='own'); $('advMsg').textContent='';
}
// 填了股票就帶出它現在的歸類；新股票預設核心倉，海外標的預設海外倉。使用者自己選過就不覆蓋
function advPick(v){ const q=String(v).trim(), t=pfNorm(q), h=PF.holdings.find(x=>x.ticker&&(x.ticker===t||x.name===q)), e=document.getElementById('advK'); if(e&&!ADV.track) e.value=h?h.track:trackFor(t); }
async function advTrade(){
  const $=id=>document.getElementById(id), btn=$('advGo'), msg=t=>{ const m=$('advMsg'); if(m) m.textContent=t||''; }, q=$('advT').value.trim(), n=Math.floor(+$('advN').value*1e4)/1e4, typed=+$('advP').value, side=advSideNow(), buy=side==='buy', own=side==='own', sell=side==='sell', sync=!own&&$('advC').checked, pick=!sell&&Object.keys(ADV_TRACK).includes(ADV.track)?ADV.track:'';
  if(btn.disabled) return; if(!q) return msg('請填股票代號或名稱。'); if(!(n>0)) return msg('請填股數。'); if($('advP').value!==''&&!(typed>0)) return msg(`${ADV_SIDE[side][1]}要大於 0。`);
  msg(''); btn.disabled=true; btn.textContent='讀取報價';
  try{
    const t=await symResolve(q); if(!t) return msg(`找不到「${q}」，請改用代號。`);
    if(isTWt(t)&&SYM.list&&!SYM.list.some(x=>x[0]===t)&&!QNAME[t]&&!PF.holdings.some(h=>h.ticker===t)) return msg(`找不到代號 ${advCode(t)}，沒有更新。`);
    const rows=PF.holdings.filter(h=>h.ticker===t).sort((a,b)=>b.shares-a.shares), h=rows[0], tw=isTWt(t);
    if(sell&&!(h&&h.shares>0)) return msg(`你沒有 ${symName(t)||advCode(t)}，不能賣出。`); if(sell&&n>h.shares) return msg(`${h.name||advCode(t)} 只有 ${h.shares.toLocaleString()} 股。`);
    if(own&&rows.length>1) return msg('這檔分成兩列，請在下面的表格直接修改。');
    const p=await pfQuote(t).catch(()=>null); if(!tw&&!pfFx) await fxLoad().catch(()=>{}); let name=(h&&h.name)||symName(t)||(p&&p.name)||''; if(!name&&tw){ const i=await pfInfo(t); name=i?i.name:''; }
    const price=typed>0?typed:own?0:p&&p.price; if(!price&&!own) return msg('暫時抓不到這檔的報價，請填成交價。');
    const fx=tw?1:pfFx; if(sync&&!fx) return msg('暫時抓不到美元匯率。請稍後再試，或取消「買賣時同步增減」。');
    if(h&&(!PF.holdings.includes(h)||(sell&&n>h.shares))) return msg('持股剛剛有變動，請確認後再按一次。');   // 等報價時可能改過表格
    advMark(); ADV.undo=structuredClone(PF); const amt=n*price*(fx||0), nm=name||advCode(t), track=pick||(h?h.track:trackFor(t)), kept=h&&!pick&&!own, at=`${TRACKS[track].label}`; let note='', head='';
    if(own){
      if(h){ if(n<h.shares) pfMarkCut(h); else if(n>h.shares) delete h.cut; h.shares=n; h.track=track; if(typed>0) h.cost=price; } else PF.holdings.push({ticker:t,name,track,shares:n,cost:price});
      const cost=h?h.cost:price; head=`已登記：${nm} ${n.toLocaleString()} 股，${cost?`平均成本 ${cost.toLocaleString()}`:'沒有填成本，先不算損益'}，歸在${at}。現金沒有變動。`; ADV.before=null;   // 登記是補資料，不是買賣，不拿來前後比較
    }else if(buy){
      if(!h) PF.holdings.push({ticker:t,name,track,shares:n,cost:price});
      else{ h.cost=h.cost>0||!h.shares?+((h.shares*h.cost+n*price)/(h.shares+n)).toFixed(4):0; h.shares+=n; h.track=track; delete h.cut; }   // 原本沒填成本就維持未知，不亂算平均
      if(!kept) note=`，歸在${at}`;
      if(sync){ const had=PF.cash, lack=amt-had; PF.cash=Math.max(0,had-amt); if(lack>1) note+=had?`。現金不足的 ${nt(lack)} 視為新投入的資金`:'。現金是 0，這筆視為新投入的資金'; }
    }else{
      if(h.cost>0) note=`，實現損益約 ${sgn((price-h.cost)*n*(fx||1),0)}${fx?'':' 美元'}`;
      h.shares=+(h.shares-n).toFixed(4); if(h.shares<=0) PF.holdings.splice(PF.holdings.indexOf(h),1); else pfMarkCut(h); if(sync) PF.cash+=amt;
    }
    PF.cash=Math.round(PF.cash); pfSave(); ADV.done=head||`已記錄：${buy?'買進':'賣出'}${nm} ${n.toLocaleString()} 股，每股 ${price.toLocaleString()}${note}。未計手續費與稅。`; ADV.ai=''; ADV.track=''; ADV.side=side;
    if(advOn()){ renderPortfolio(); if(matchMedia('(pointer:fine)').matches) $('advT').focus({preventScroll:true}); }   // 電腦上可以接著打下一筆；手機不叫出鍵盤
  }finally{ const b=$('advGo'); if(b){ b.disabled=false; b.textContent='更新並分析'; } }
}
// 第一次填現金是補資料，不拿來前後比較
function advCash(v){ const first=!PF.cash; pfSetCash(v); if(first) ADV.before=null; advPaint(); }
// 在下面的表格直接改：名單有變就重畫報告區並補抓資料
function advEdited(){ if((heldList().length>0)!==!!document.getElementById('advTop')) renderPortfolio(); else advLoad(); }
function advUndo(){ if(!ADV.undo) return; PF=ADV.undo; ADV.undo=null; ADV.done=''; ADV.ai=''; pfSave(); renderPortfolio(); toast('已復原上一筆'); }

// ─── 風險：用目前持股回推近 60 日，跟加權指數逐日比 ─────────
function advRisk(c){
  const m=mktTempData||{}, D=((m._day?m._day.l:m.dates)||[]).slice(-60), I=((m._day?m._day.c:m.closes)||[]).slice(-60); if(D.length<41||D.length!==I.length) return null;
  const use=[], skip=[]; c.rows.filter(r=>r.value>0).forEach(r=>{
    const q=pfPrices[r.t]||{}, s=q.dayCloses||q.closes||[], d=q.dates||[]; if(s.length<41||s.length!==d.length) return skip.push(r.name||r.t);
    let j=-1; const p=D.map(x=>{ while(j+1<d.length&&(isTWt(r.t)?d[j+1]<=x:d[j+1]<x)) j++; return j<0?null:s[j]; });   // 美股當天收盤在台股之後，對齊到前一天
    use.push({r,p}); });
  if(!use.length) return null; const from=Math.max(...use.map(u=>u.p.findIndex(v=>v!=null))); if(from<0||D.length-from<41) return null;
  const last=u=>u.p[u.p.length-1], V=D.map((_,k)=>k<from?null:use.reduce((s,u)=>s+u.r.value*u.p[k]/last(u),0)).slice(from), X=I.slice(from), n=V.length, ret=a=>a.slice(1).map((v,i)=>v/a[i]-1);
  const pr=ret(V), xr=ret(X), mean=a=>a.reduce((x,y)=>x+y,0)/a.length, cov=(a,b)=>{ const x=mean(a), y=mean(b); return a.reduce((s,v,i)=>s+(v-x)*(b[i]-y),0)/(a.length-1); }, vp=cov(pr,pr), vx=cov(xr,xr); if(!(vp>0&&vx>0)) return null;
  let peak=0, mdd=0; V.forEach(v=>{ peak=Math.max(peak,v); mdd=Math.min(mdd,v/peak-1); }); const tot=use.reduce((s,u)=>s+u.r.value,0), b20=V[n-21];
  const by=new Map(); use.forEach(u=>{ const p=u.p.slice(from), w=u.r.value/tot, o=by.get(u.r.t)||{t:u.r.t,name:u.r.name||u.r.t,w:0,rc:0,c20:0,r20:(p[n-1]/p[n-21]-1)*100}; o.w+=w*100; o.rc+=w*cov(ret(p),pr)/vp*100; o.c20+=u.r.value*(1-p[n-21]/p[n-1])/b20*100; by.set(u.r.t,o); });
  return {n:n-1,beta:cov(pr,xr)/vx,vol:Math.sqrt(vp*245)*100,mvol:Math.sqrt(vx*245)*100,mdd:mdd*100,r20:(V[n-1]/b20-1)*100,m20:(X[n-1]/X[n-21]-1)*100,items:[...by.values()].sort((a,b)=>b.rc-a.rc),cover:tot/c.total*100,skip};
}

// ─── 最新趨勢 × 你的部位 ──────────────────────────────────
function advTrends(c,R){
  const out=[], add=(tone,b,s)=>out.push({tone,b,s:s.filter(Boolean).join('。')+'。'}), m=mktTempData||{}, M=factsAll()._macro||{}, inv=c.total, held=c.rows.filter(r=>r.value>0), F=t=>factsAll()[t]||{}, L=a=>a[a.length-1];
  if(!inv) return out; const part=f=>held.filter(f).reduce((s,r)=>s+r.value,0)/inv*100, pc=v=>v.toFixed(0)+'%', nm=a=>a.slice(0,3).map(r=>r.name||advCode(r.t)).join('、')+(a.length>3?`等 ${a.length} 檔`:''), lack=(a,x)=>a.length?`${nm(a)}還沒抓到${x}，沒有算進來`:'', stk=held.filter(r=>isTWt(r.t)&&!isETF(r.t));
  const c0=m.closes||[], s=c0.length?techSignal(c0):null;
  if(s) add(s.tone,`加權指數${s.label}，離月線 ${sgn((L(c0)/avgN(c0,20)-1)*100,1,'%')}`,[R?`你的股票跟大盤的連動約 ${R.beta.toFixed(2)} 倍`:'',R&&R.beta>0?`大盤再跌 10%，估計少 ${nt(R.beta*.1*inv)}，約總資產的 ${(R.beta*10*inv/c.gross).toFixed(1)}%`:'',`站上月線的持股占股票 ${pc(part(r=>r.maDist>=0))}`]);
  if(R){ const d=R.r20-R.m20, a=[...R.items].sort((x,y)=>x.c20-y.c20), lo=a[0], hi=L(a), f=x=>`${x.name} ${sgn(x.r20,1,'%')}`;
    add(d>1?'good':d<-1?'bad':'warn',`近 20 日你的組合 ${sgn(R.r20,1,'%')}，${Math.abs(d)<=1?'和大盤差不多':(d>0?'贏':'輸')+`大盤 ${Math.abs(d).toFixed(1)} 個百分點`}`,[lo.c20<0?`拖累最多的是${f(lo)}，影響 ${sgn(lo.c20,1)} 個百分點`:'',hi.c20>0?`幫助最大的是${f(hi)}，貢獻 ${sgn(hi.c20,1)} 個百分點`:'','以目前持股回推，不含股息']); }
  const ind=f=>Object.entries(c.byInd).filter(([k])=>f.test(k)).reduce((s,[,v])=>s+v,0)/c.gross*100, semi=ind(/半導體/), elec=ind(/半導體|電子|電腦|通信|光電|資訊/), ts=c.tsmc.direct+c.tsmc.via, x20=chgN(M.sox,20);
  if(elec>0&&x20!=null){ const up=L(M.sox)>=avgN(M.sox,20);
    add(up?'good':elec>50?'bad':'warn',`費城半導體 20 日 ${sgn(x20,1,'%')}，${up?'站上':'低於'}月線`,[`半導體${c.tsmc.via?'含 0050 裡的台積電':''}占總資產 ${pc(semi)}，連同其他電子類共 ${pc(elec)}`,c.tsmc.via?`光台積電就等於 ${pc(ts/c.gross*100)}`:'',elec>50?'這些股票容易同漲同跌，新資金先往其他產業或大盤 ETF 分散':'',lack(stk.filter(r=>!r.industry),'產業資料')]); }
  const I=held.filter(r=>F(r.t).inst&&F(r.t).inst.fSum5!=null);
  if(I.length||m.instNet5!=null){ const share=k=>I.filter(r=>Math.sign(F(r.t).inst.fSum5)===k).reduce((a,r)=>a+r.value,0)/inv*100, b=share(1), v=share(-1), run=I.filter(r=>F(r.t).inst.fRun<=-3);
    add(!I.length?(m.instNet5>0?'good':'bad'):b>v+10?'good':v>b+10?'bad':'warn',I.length?`外資五日買超的持股占 ${pc(b)}，賣超的占 ${pc(v)}`:`三大法人五日 ${sgn(m.instNet5,0,' 億')}`,[I.length&&m.instNet5!=null?`全市場三大法人五日 ${sgn(m.instNet5,0,' 億')}`:'',run.length?`外資連續賣超三天以上：${nm(run)}`:I.length?'沒有持股被外資連續賣超三天以上':'',I.length?lack(held.filter(r=>isTWt(r.t)&&!I.includes(r)),'法人資料'):'']); }
  const P=held.filter(r=>F(r.t).perPctile!=null), T=calcMktTemp(m);
  if(P.length){ const hi=P.filter(r=>F(r.t).perPctile>=70), lo=P.filter(r=>F(r.t).perPctile<=35), w=a=>a.reduce((x,r)=>x+r.value,0)/inv*100;
    add(w(hi)>w(lo)+10?'bad':w(lo)>w(hi)+10?'good':'warn',`本益比在一年高檔的持股占 ${pc(w(hi))}，低檔的占 ${pc(w(lo))}`,[hi.length?`偏貴：${nm(hi)}`:'',lo.length?`相對便宜：${nm(lo)}`:'',T?`台股溫度 ${T.score}，${T.level.label}`:'',lack(stk.filter(r=>!P.includes(r)),'本益比')]); }
  const f=chgN(M.fx,20), by=M.bond&&M.bond.length>20?L(M.bond)-M.bond[M.bond.length-21]:null, us=held.filter(r=>!isTWt(r.t)).reduce((a,r)=>a+r.value,0);
  if(f!=null||by!=null) add(by>.2?'bad':by<-.2?'good':'warn',[f!=null?`美元 20 日${f>=0?'升':'貶'} ${Math.abs(f).toFixed(1)}%`:'',by!=null?`美國十年債 ${L(M.bond).toFixed(2)}%，20 日 ${sgn(by,2)} 個百分點`:''].filter(Boolean).join('；'),[us?`海外資產占股票 ${pc(us/inv*100)}，台幣每升值 1% 約少 ${nt(us*.01)}`:'你的股票都以台幣計價，沒有匯率分散',by>.2?'利率走升時，高本益比股票的壓力較大':'']);
  return out;
}

// ─── 結論 ────────────────────────────────────────────────
function advHead(c,A,R){
  const miss=pfMissing(c), E=marketVerdict(marketExperts(mktTempData,c)); if(miss.length) return {h:'等報價到齊再下結論',s:`${missText(miss)}，占比還算不準。`};
  const bad=A.sells.filter(s=>s.bad), over=A.sells.filter(s=>!s.bad), nm=a=>a.slice(0,3).map(s=>s.name).join('、')+(a.length>3?`等 ${a.length} 檔`:''), p=[], cut=bad.filter(s=>c.rows.some(r=>r.t===s.t&&brokeState(r).st==='loss')), brk=bad.filter(s=>!cut.includes(s));
  if(cut.length) p.push(`把虧損超過停損線的${nm(cut)}賣出`); if(brk.length) p.push(`把跌破月線的${nm(brk)}減碼`); if(over.length) p.push(`把${nm(over)}降到上限以內`); if(A.short) p.push(`把預備金補足，還差 ${nt(A.short)}`);
  const b=A.buys.filter(x=>x.amt); if(b.length&&p.length<2) p.push(`${p.length?'':'可以'}分批補${b.map(x=>ALLOC_NAME[x.k]).join('與')}`); if(!p.length&&A.ladder) p.push('現金先留著，照空頭階梯分檔投入');
  return {h:p.length>1?`先${p[0]}，再${p.length>2?p[1]+'，最後'+p[2]:p[1]}`:p[0]||'配置在目標附近，照原計畫持有',s:`大盤：${E.head}。${R?`以目前持股計算，近 20 日 ${sgn(R.r20,1,'%')}，同期大盤 ${sgn(R.m20,1,'%')}。`:''}`};
}
function advDiff(c){
  if(pfMissing(c).length) return ''; const now=advSnap(c), names=t=>symName(t)||t, moved=b=>[...new Set([...Object.keys(b.sh),...Object.keys(now.sh)])].filter(t=>(b.sh[t]||0)!==(now.sh[t]||0)).map(t=>`${names(t)} ${(b.sh[t]||0).toLocaleString()} → ${(now.sh[t]||0).toLocaleString()} 股`).concat(b.cash!==now.cash?[`現金 ${nt(b.cash)} → ${nt(now.cash)}`]:[]);
  let b=ADV.before&&ADV.before.date===now.date&&!ADV.before.skip?ADV.before:null, title='這次更新的影響', old='更新前', ch=b?moved(b):[]; if(!ch.length){ b=rpGet().filter(x=>x.date<now.date).pop(); if(!b) return ''; ch=moved(b); title=`跟 ${fmtDate(b.date)} 的報告比`; old=fmtDate(b.date); }
  if(!ch.length){ const d=now.gross-b.gross, k=b.v===2?now.pass-b.pass:0; return `<section class="sheet mt-4"><h2 class="h">${esc(title)}</h2><p class="mt-1">股數與現金沒有變動。總資產${d?` <b class="${upCls(d)}">${sgn(d,0)}</b>，來自股價${heldList().some(t=>!isTWt(t))?'與匯率':''}漲跌`:'不變'}；紀律檢核${k?`${k>0?'多':'少'}通過 ${Math.abs(k)} 項`:'結果相同'}。</p></section>`; }
  const same=b.v===2, P=v=>v.toFixed(1)+'%', D=v=>Math.abs(v)<.05?'不變':sgn(v,1)+' 個百分點', row=(l,x,y,d)=>`<tr><td>${l}</td><td class="n">${x}</td><td class="n"><b>${y}</b></td><td class="n c-flat">${d}</td></tr>`, pr=(l,k)=>row(l,P(b[k]),P(now[k]),D(now[k]-b[k])), g=now.gross-b.gross;
  return `<section class="sheet mt-4"><h2 class="h">${esc(title)}</h2>${ch.length?`<p class="c-flat mt-1">${esc(ch.slice(0,6).join('；'))}${ch.length>6?` 等 ${ch.length} 項`:''}</p>`:''}
    <table class="tbl adv-d"><thead><tr><th>項目</th><th class="n">${esc(old)}</th><th class="n">現在</th><th class="n">變化</th></tr></thead><tbody>${row('總資產',nt(b.gross),nt(now.gross),g?sgn(g,0):'不變')}${row('現金',nt(b.cash),nt(now.cash),now.cash===b.cash?'不變':sgn(now.cash-b.cash,0))}${same?pr('核心倉','core')+pr('海外倉','sea')+pr('衛星倉','sat')+pr('防禦倉','def')+pr('台積電等效','ts'):''}${pr('最大個股','top')}${!same?'':row('紀律檢核',b.pass+' / 8',now.pass+' / 8',now.pass===b.pass?'不變':now.pass>b.pass?`多通過 ${now.pass-b.pass} 項`:`少通過 ${b.pass-now.pass} 項`)}</tbody></table>${same?'':'<p class="src" style="white-space:normal">上次的報告用舊的三層分類，四層比例與紀律檢核從下一次開始比較。</p>'}</section>`;
}

// ─── 版面 ────────────────────────────────────────────────
function advHTML(){
  const has=heldList().length>0, now=advSideNow(), S=ADV_SIDE[now], seg=Object.keys(ADV_SIDE).map(k=>`<button data-k="${k}" class="${k===now?'on':''}" aria-pressed="${k===now}" onclick="advSide('${k}')">${ADV_SIDE[k][0]}</button>`).join(''), enter='onkeydown="if(event.key===\'Enter\')advTrade()"';
  return `<section class="sheet no-print"><h2 class="h mb-3">更新持股 <span class="src">只存在這台裝置</span></h2>
      <div class="adv-f"><div class="seg" id="advSide" role="group" aria-label="登記方式">${seg}</div>
        <label><span>股票</span><input id="advT" class="fld" list="advL" autocomplete="off" placeholder="代號或名稱" onchange="advPick(this.value)" ${enter}></label><datalist id="advL">${PF.holdings.filter(h=>h.ticker).map(h=>`<option value="${esc(advCode(h.ticker))}">${esc(h.name)}</option>`).join('')}</datalist>
        <label><span>股數</span><input id="advN" class="fld" type="number" min="0" inputmode="decimal" placeholder="1 張是 1000" ${enter}></label>
        <label><span id="advPl">${S[1]}</span><input id="advP" class="fld" type="number" min="0" step="0.01" inputmode="decimal" placeholder="${S[2]}" ${enter}></label>
        <label id="advKw" class="${now==='sell'?'off':''}"><span>歸類</span><select id="advK" class="fld" onchange="ADV.track=this.value">${Object.entries(ADV_TRACK).map(([k,l])=>`<option value="${k}">${l}</option>`).join('')}</select></label>
        <button class="btn pri" id="advGo" onclick="advTrade()">更新並分析</button></div>
      <div class="adv-o"><label>現金 <input id="advCash" class="fld" type="number" min="0" inputmode="numeric" value="${PF.cash||''}" placeholder="還沒填" onchange="advCash(this.value)"></label><label>其中預備金 <input id="advRes" class="fld" type="number" min="0" inputmode="numeric" value="${planGet().reserve??''}" placeholder="還沒填" onchange="planEdit('reserve',this.value)"></label><label id="advSync" class="${now==='own'?'off':''}"><input type="checkbox" id="advC" checked> 買賣時同步增減</label><span id="advMsg" class="c-bad" role="alert"></span></div>
      ${ADV.done?`<p class="mt-2" id="advDone" role="status">${esc(ADV.done)} <button class="link" onclick="advUndo()">復原</button></p>`:''}
      <details class="adv-e" ${ADV.open?'open':''} ontoggle="ADV.open=this.open"><summary>直接修改股數、成本與歸類</summary><div class="flex justify-end mb-2"><button class="btn" onclick="pfAdd()">新增一列</button></div>${pfTableHTML(pfCompute(),true)}</details>
      <details class="adv-e" ${ADV.plan?'open':''} ontoggle="ADV.plan=this.open"><summary>我的計畫：目標比例、階梯與燈號門檻</summary>${planHTML()}</details></section>
    ${has?`<section class="sheet mt-4" id="advTop"></section><div id="advDiff"></div>
      <div class="board b2 mt-4 items-start"><div class="space-y-4"><section class="sheet" id="advTrend"></section><section class="sheet" id="advRisk"></section></div><div class="space-y-4"><section class="sheet" id="advAlloc"></section><section class="sheet" id="advRules"></section></div></div>
      <section class="sheet mt-4" id="advLadder"></section>
      <section class="sheet mt-4" id="advList"></section>
      <section class="sheet mt-4" id="advNews"></section>
      <div id="advAI" class="no-print"></div>`
    :`<div class="welcome"><h1>先登記你手上的股票</h1><p class="c-flat">選「已持有」，填股數和平均成本，現金也一起填。之後有買賣，再用買進、賣出記錄。登記後會馬上產生報告：最新行情對你持股的影響、資產配置，以及每一檔該怎麼做。</p></div>`}`;
}
function advPaint(){
  if(!document.getElementById('advTop')) return; const c=pfCompute(), A=allocPlan(c), miss=pfMissing(c), R=miss.length?null:advRisk(c), H=advHead(c,A,R), T=advTrends(c,R);
  hmPut('advTop',`<div class="flex items-center justify-between gap-3 flex-wrap"><h2 class="h">資產顧問報告 <span class="src">${twNow().date}　規則推算</span></h2><div class="flex items-center gap-3 flex-wrap">${liveBadge()}<button class="btn no-print" onclick="advLoad(true)" ${ADV.loading?'disabled':''}>${ADV.loading?'讀取最新資料':'重新讀取'}</button><button class="btn no-print" onclick="exportPDF()">存成 PDF</button></div></div>
    <p class="verdict">${esc(H.h)}</p><p>${esc(H.s)}</p>${c.cash?'':'<p class="c-warn">還沒填現金，先當作 0 計算。在上面填現金與預備金後會重新計算。</p>'}<div class="mt-3">${pfSummaryHTML(c)}</div>`);
  hmPut('advDiff',advDiff(c));
  hmPut('advTrend',`<h2 class="h">最新趨勢對你的影響</h2>${miss.length?`<p class="c-warn mt-2">${esc(missText(miss))}，等報價到齊再分析。</p>`:T.length?`<ul class="adv-t">${T.map(x=>`<li>${dot(x.tone)}<div><b>${esc(x.b)}</b><p>${esc(x.s)}</p></div></li>`).join('')}</ul>`:`<p class="c-mute mt-2">${ADV.loading?'讀取中':'抓不到行情，請稍後重新讀取。'}</p>`}`);
  hmPut('advAlloc',allocHTML(c)+hmIndustry(c)); hmPut('advRules',advRulesHTML(c,miss)); hmPut('advLadder',ladderHTML(A)); hmPut('advRisk',advRiskHTML(R,c)); hmPut('advList',advListHTML(c,A,R));
  const N=newsPick([...c.rows].filter(r=>r.value>0).sort((a,b)=>b.value-a.value).map(r=>({t:r.t,name:r.name||r.t})),6);
  hmPut('advNews',`<h2 class="h">持股相關新聞 <span class="src">近三天</span></h2>${N.length?`<ul class="news n2">${N.map(newsItem).join('')}</ul>`:`<p class="c-mute mt-2">${ADV.loading?'讀取中':'近三天沒有相關新聞。'}</p>`}`);
  hmPut('advAI',advAIHTML()); if(!ADV.loading) rpSave(c);
}
function advRulesHTML(c,miss){
  if(miss.length) return `<h2 class="h">紀律檢核</h2><p class="c-mute mt-2">等報價到齊再檢核。</p>`; const L=pfRules(c), bad=L.filter(r=>!r.pass);
  return `<h2 class="h">紀律檢核 <span class="src">${L.length-bad.length} / ${L.length} 項通過</span></h2>${bad.length?`<table class="w-full mt-1"><tbody>${bad.map(r=>`<tr class="border-b border-slate-100 last:border-0"><td class="py-2">${dot('bad')}<span class="ml-2">${r.label}</span></td><td class="py-2 text-right c-bad">${esc(r.txt)}</td></tr>`).join('')}</tbody></table>`:`<p class="mt-1">${L.length} 項都通過。</p>`}`;
}
function advRiskHTML(R,c){
  if(!R) return `<h2 class="h">風險從哪裡來</h2><p class="c-mute mt-2">${ADV.loading?'讀取中':pfMissing(c).length?'等報價到齊再計算。':'要有 40 天以上的日收盤與加權指數才能計算。'}</p>`;
  const top=R.items.slice(0,5), mx=Math.max(...top.map(x=>Math.max(x.rc,x.w)),1), hot=R.items.filter(x=>x.rc>x.w*1.3&&x.rc>=5).slice(0,3), k=(l,v,s)=>`<div><span>${l}</span><b>${v}</b><span>${s}</span></div>`;
  return `<h2 class="h">風險從哪裡來 <span class="src">近 ${R.n} 個交易日，以目前持股回推</span></h2>
    <div class="stats adv-s">${k('年化波動',R.vol.toFixed(0)+'%',`大盤 ${R.mvol.toFixed(0)}%`)}${k('與大盤連動',R.beta.toFixed(2)+' 倍',R.beta>1.1?'跌得比大盤多':R.beta<.9?'跌得比大盤少':'和大盤相近')}${k('最大回落',R.mdd.toFixed(1)+'%','期間高點到低點')}</div>
    <h3 class="h mt-4 mb-1">波動貢獻最多的持股</h3>${top.map(x=>`<div class="al in"><span>${esc(x.name)}</span><div class="al-b" title="波動貢獻 ${x.rc.toFixed(1)}%，占股票 ${x.w.toFixed(1)}%"><i style="width:${Math.max(0,x.rc)/mx*100}%;background:var(--s1)"></i><u style="left:${x.w/mx*100}%"></u></div><b>${x.rc.toFixed(0)}%</b><small>占 ${x.w.toFixed(0)}%</small></div>`).join('')}
    <p class="al-k"><i></i>占股票的比重。${hot.length?`${esc(hot.map(x=>x.name).join('、'))}的波動貢獻明顯高於比重，要降風險先減這裡。`:'波動貢獻和比重大致相符。'}${R.skip.length?`${esc(R.skip.slice(0,3).join('、'))}的歷史資料不足，沒有計入。`:''}</p>`;
}
function advListHTML(c,A,R){
  const rk=t=>{ const i=A.sells.findIndex(s=>s.t===t); return i<0?99:i; }, miss=pfMissing(c).length, rows=c.rows.filter(r=>r.t&&r.shares>0).sort((a,b)=>rk(a.t)-rk(b.t)||(b.value||0)-(a.value||0)), r20=t=>{ const x=R&&R.items.find(i=>i.t===t); return x?x.r20:null; };
  return `<h2 class="h">逐檔建議 <span class="src">先處理的排前面，點名稱看完整分析</span></h2><table class="tbl hm-t mt-1"><thead><tr><th>標的</th><th class="n">損益</th><th class="w-vt"><i>基本</i><i>估值</i><i>籌碼</i><i>技術</i></th><th>結論</th><th class="n">占比</th><th class="nx">怎麼做</th></tr></thead><tbody>${rows.map(r=>{
    const x=liteReal(r.t), V=buildView(x), n=nextStep(r.t,V,x), m=r.ma20, ref=isBroadETF(r.t)?null:stopRef(r,m), stop=ref&&ref.p, d=r20(r.t);
    return `<tr><td class="w-id"><button onclick="quickRun('${esc(r.t)}')"><b>${esc(r.name||advCode(r.t))}</b><small>${esc(advCode(r.t))}　${TRACKS[r.track].label}</small></button></td><td class="n w-px"><b class="${upCls(r.plPct)}">${r.plPct==null?'—':sgn(r.plPct,1,'%')}</b><small>${d==null?'':`20 日 ${sgn(d,1,'%')}`}</small></td>
      <td class="w-vt">${V.votes.map(voteCell).join('')}</td><td class="w-ac"><b style="color:${actColor(V.act)}">${V.act?V.actz:isETF(r.t)?'ETF':x?'資料不足':'等報價'}</b></td><td class="n w-pc">${r.value!=null&&!miss?(r.value/c.gross*100).toFixed(1)+'%':'—'}</td>
      <td class="w-nx">${esc(n[0])}${n[1]?`<small>${esc(n[1])}</small>`:''}${stop&&r.price>stop?`<small>${n[1].includes(px(stop))?'':`停損參考 ${px(stop)}　`}<button class="link no-print" onclick="levelAlert('${esc(r.t)}',${+stop.toFixed(4)})" aria-label="${esc(r.name||r.t)} 跌到停損參考價時提醒我">到價提醒我</button></small>`:''}</td></tr>`; }).join('')}</tbody></table>`;
}

// ─── 讀取最新資料：先畫已有的，再逐步補齊 ──────────────────
async function advLoad(force){
  if(ADV.loading){ ADV.again=true; return; } ADV.loading=true; const late=()=>{ if(advOn()) pfRecompute(); }, list=heldList(); late();
  try{
    await Promise.all([ pfRefresh([...new Set([...list,'2330.TW'])],force===true).then(()=>{ late(); checkAlerts(); }), fetchMarketIndicators().then(late).catch(()=>{}), fetchMktData().then(late).catch(()=>{}), fetchMacro().then(late).catch(()=>{}) ]);
    for(let i=0;i<list.length;i+=2){ await Promise.all(list.slice(i,i+2).map(t=>fetchFacts(t).catch(()=>null))); late(); }
    await newsLoad(pfCompute().rows.filter(r=>r.value>0).sort((a,b)=>b.value-a.value).slice(0,6).map(r=>r.t));
  }finally{ ADV.loading=false; late(); if(ADV.again){ ADV.again=false; if(advOn()) advLoad(); } }
}

// ─── AI 深入解讀（有 Worker 才出現；只送比重與百分比，送出前確認）───
function advAIHTML(){
  if(!isAIReady()) return ''; const body=ADV.aiBusy?'<p class="c-mute mt-2">分析中，約 10 到 30 秒</p>':(ADV.aiErr?`<p class="c-bad mt-2">AI 沒有完成：${esc(ADV.aiErr)}</p>`:'')+(ADV.ai?`<div class="mt-2" style="white-space:pre-wrap">${esc(ADV.ai)}</div>`:'')+`<button class="btn mt-3" onclick="advAI()">${ADV.ai?'重新解讀':'請 AI 解讀這份報告'}</button>`;
  return `<section class="sheet mt-4"><h2 class="h">AI 深入解讀 ${srcBadge('ai')}</h2><p class="src" style="white-space:normal">只送股票名稱、比重、損益百分比與上面的趨勢，不送金額、股數與成本，送出前會再確認。</p>${body}</section>`;
}
function advBrief(){
  const c=pfCompute(), A=allocPlan(c), R=advRisk(c), hide=s=>s.replace(/，?(估計少|約少) NT\$[\d,]+/g,'');   // 金額一律不送
  return [`配置（占投資金額）：${A.rows.map(r=>`${ALLOC_NAME[r.k]} ${r.cur.toFixed(0)}%，目標 ${r.tar}%`).join('；')}`,`持股：${c.rows.filter(r=>r.value>0).map(r=>`${r.name||r.t}（${TRACKS[r.track].label}，${r.industry||'未分類'}）占 ${(r.value/c.gross*100).toFixed(1)}%，損益 ${r.plPct==null?'未填成本':sgn(r.plPct,1,'%')}`).join('；')}`,
    R?`風險：年化波動 ${R.vol.toFixed(0)}%，Beta ${R.beta.toFixed(2)}，最大回落 ${R.mdd.toFixed(1)}%`:'',`紀律未通過：${pfRules(c).filter(r=>!r.pass).map(r=>r.label+'，目前'+r.txt).join('；')||'無'}`,`趨勢：\n${advTrends(c,R).map(x=>`${x.b}。${hide(x.s)}`).join('\n')}`].filter(Boolean).join('\n');
}
async function advAI(){
  if(!isAIReady()||ADV.aiBusy) return; if(pfMissing(pfCompute()).length) return toast('等報價到齊再請 AI 解讀','warn');
  if(!confirm('會把「持股名稱、比重、損益百分比與市場趨勢」送到 Anthropic 分析，不含金額、股數與成本。確定送出？')) return;
  ADV.aiBusy=true; ADV.aiErr=''; advPaint();
  try{ ADV.ai=cleanDeep(await callClaude(`你是資產配置顧問，依核心、海外、衛星、防禦四層檢視投資組合，目標比例寫在資料裡，分母是投資金額，現金與預備金另外算。上限占總資產：單一個股低於 ${THRESHOLDS.SINGLE_STOCK_MAX}%、單一產業低於 ${THRESHOLDS.SINGLE_SECTOR_MAX}%（含 0050 裡的台積電）、衛星單檔低於 ${THRESHOLDS.SAT_POSITION_MAX}%；大盤 ETF 不算單一個股；衛星倉虧損 ${Math.abs(THRESHOLDS.SAT_LOSS_ALERT)}% 就停損。只能引用提供的數字，沒有的就說沒有。用繁體中文純文字，不用 Markdown 符號，分四段：目前最大的問題、最新趨勢怎麼影響這個組合、接下來三個動作、什麼情況代表判斷錯了。總長 500 字內。`,advBrief(),4000)); }
  catch(e){ ADV.aiErr=e.message; } finally{ ADV.aiBusy=false; if(advOn()) advPaint(); }
}
