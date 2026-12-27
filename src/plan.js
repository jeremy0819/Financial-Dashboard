// ─── plan.js ─────────────────────────────────────────────
// 我的計畫：四層目標比例、預備金、ETF 穿透、空頭加碼階梯、三燈號、目標金額
//   個人數字（預備金、目標金額、每月投入、自訂門檻）只存 localStorage 的 PLAN_KEY，程式碼裡不放
//   四層比例的分母是「投資金額」：股票加可動用現金。現金與預備金不占比例，先扣預備金，剩下的才拿來投入
//   單一個股、產業這些上限另外看，分母是總資產
// 依賴：core.js（lsGet）、portfolio.js、experts.js（只在執行時呼叫）
// ─────────────────────────────────────────────────────────
const PLAN_KEY='kaku_plan_v1';
const LAYERS=['core','overseas','satellite','defense'];
const ALLOC={safe:['保守',{core:45,overseas:20,satellite:5,defense:30}],mid:['穩健',{core:55,overseas:20,satellite:10,defense:15}],bold:['積極',{core:55,overseas:15,satellite:15,defense:15}]};
const ALLOC_NAME={core:'核心倉',overseas:'海外倉',satellite:'衛星倉',defense:'防禦倉',cash:'現金'};
const ALLOC_COLOR={core:'var(--s1)',overseas:'var(--s4)',satellite:'var(--s2)',defense:'var(--s5)',cash:'var(--s3)'};
// 沒填的燈號門檻用近期行情自動算（20 日均價、60 日低點），不寫死點位，才不會過期
const PLAN_DEF={w0050:56,rate:7,drop1:30,drop2:40};
const PLAN_LIM={reserve:[0,1e10],goal:[1,1e12],monthly:[0,1e9],rate:[0,50],w0050:[0,100],drop1:[5,90],drop2:[5,95],peak:[1,1e6],fxGreen:[20,50],fxRed:[20,50],sox:[1,1e6]};
const RESERVE_DEF=15;   // 還沒填預備金時，先保留總資產的 15%

function planGet(){
  const o=lsGet(PLAN_KEY,{}), p={}; Object.entries(PLAN_LIM).forEach(([k,[lo,hi]])=>{ const v=o[k]; p[k]=typeof v==='number'&&v>=lo&&v<=hi?v:PLAN_DEF[k]??null; });
  p.used=[0,1,2].map(i=>!!(Array.isArray(o.used)&&o.used[i]===true)); const t=o.tar;
  p.tar=t&&typeof t==='object'&&LAYERS.every(k=>typeof t[k]==='number'&&t[k]>=0&&t[k]<=100)&&LAYERS.reduce((s,k)=>s+t[k],0)===100?Object.fromEntries(LAYERS.map(k=>[k,t[k]])):null; return p;
}
function planSave(patch){ const o={...lsGet(PLAN_KEY,{}),...patch}; Object.keys(o).forEach(k=>{ if(o[k]==null) delete o[k]; }); try{ localStorage.setItem(PLAN_KEY,JSON.stringify(o)); }catch(e){ toast('儲存空間不足，沒有存入','warn'); } }
function planSet(k,v){
  const L=PLAN_LIM[k]; if(!L) return false; if(String(v).trim()===''){ planSave({[k]:null}); return true; }
  const n=Number(v); if(!Number.isFinite(n)||n<L[0]||n>L[1]){ toast(`這個數字要在 ${L[0].toLocaleString()} 到 ${L[1].toLocaleString()} 之間，沒有存入`,'warn'); return false; } planSave({[k]:n}); return true;
}
const riskKey=()=>{ const k=lsGet(UI_KEY,{}).risk; return k==='own'&&planGet().tar?'own':Object.keys(ALLOC).includes(k)?k:'mid'; };
const tarGet=()=>{ const k=riskKey(); return k==='own'?planGet().tar:ALLOC[k][1]; };
const wan=v=>v>=1e4?(v/1e4).toLocaleString('en-US',{maximumFractionDigits:1})+' 萬':Math.round(v).toLocaleString();

// ─── 分類：海外 ETF、ETF 裡的台積電 ───────────────────────
const US_BROAD=new Set('VOO SPY IVV SPLG SPYM VTI ITOT SCHB VT ACWI VXUS IXUS VEU ACWX VEA IEFA EFA VWO IEMG EEM VUG VTV SCHD VYM VIG DGRO RSP QQQ QQQM BND AGG BNDW BNDX SGOV VGIT'.split(' '));
const US_TECH=new Set('QQQ QQQM VGT XLK SOXX SOXQ SMH'.split(' '));
const isUSFund=t=>US_BROAD.has(t)||US_TECH.has(t);
const tw50=t=>/^(0050|006208)\./.test(t||''), tsmcIn=t=>tw50(t)?planGet().w0050/100:0;   // 這兩檔追蹤同一個指數
const trackFor=t=>isTWt(t)||!t?'core':'overseas';   // 新股票的預設歸類；一定要讓使用者看得到、改得掉
const isFundInd=k=>/ETF/i.test(k);
const TECH_IND=/半導體|電子|光電|電腦|通信|資訊|美股/;

// ─── 現金：先扣預備金，剩下的才可動用 ─────────────────────
// base 是四層比例的分母；預備金不夠時，現金全部算預備金
function cashSplit(c,cash){ const P=planGet(), rs=c.planning?0:P.reserve??c.gross*RESERVE_DEF/100, had=cash??c.cash; return {rs,set:c.planning||P.reserve!=null,spare:Math.max(0,had-rs),base:Math.max(c.gross-Math.min(rs,had),1e-9)}; }

// ─── 大盤條件：月線下或過熱時，衛星倉不補（回傳原因，空字串代表可以補）──
function satHold(){
  const m=mktTempData; if(!m||!m.taiex) return '還沒抓到加權指數'; const T=calcMktTemp(m), m20=avgN(m.closes||[],20); if(T&&T.score>=70) return `台股溫度 ${T.score} 偏熱`;
  return m20&&m.taiex<m20?`加權指數在月線 ${px(m20)} 之下`:'';
}

// ─── 三燈號 ──────────────────────────────────────────────
function lightsGet(){
  const M=factsAll()._macro||{}, m=mktTempData||{}, P=planGet(), out=[], add=(name,cond,tone,now)=>out.push({name,cond,tone,now});
  { const x=M.fx||[], f=x.slice(-3), n=m.foreignNet, v=f[2], ok=x.length>20, lo=P.fxGreen??(ok?avgN(x,20):0), hi=P.fxRed??(ok?Math.max(...x.slice(-21,-1)):0);
    add('台幣止貶',ok?`連三日收在 ${lo.toFixed(2)}${P.fxGreen==null?'（20 日均價）':' '}以下，且外資單日賣超不到 100 億；高於 ${hi.toFixed(2)}${P.fxRed==null?'（20 日最高）':' '}是紅燈`:'匯率連三日低於門檻，且外資賣超縮小',!ok?'na':v>hi?'bad':n!=null&&n>-100&&f.every(y=>y<=lo)?'good':'warn',!ok?'還沒抓到匯率':`美元 ${v.toFixed(3)} 元${n!=null?`，外資單日 ${sgn(n,0,' 億')}`:'，外資買賣超還沒抓到'}`); }
  { const x=M.sox||[], s=x.slice(-3), q=pfPrices['2330.TW']||{}, c=q.dayCloses||q.closes||[], ok=x.length>=40&&c.length>=40, lv=P.sox??(ok?Math.min(...x.slice(-63,-3)):0), low=ok?Math.min(...c.slice(-63,-3)):0, fresh=ok&&Math.min(...c.slice(-3))<low;
    add('晶片股止穩',ok?`費半連三日守住 ${Math.round(lv).toLocaleString()}${P.sox==null?'（近 60 日低點）':''}，且台積電三天內沒有再創近 60 日收盤新低`:'費半守住低點，且台積電不再創新低',!ok?'na':s[2]<lv||c[c.length-1]<low?'bad':s.every(y=>y>=lv)&&!fresh?'good':'warn',!ok?'還沒抓到費半或台積電':`費半 ${Math.round(s[2]).toLocaleString()}；台積電${fresh?'三天內創了近 60 日收盤新低':'沒有再創近 60 日收盤新低'}`); }
  { const r=(Array.isArray(M.fed)?M.fed:[]).filter(y=>Array.isArray(y)&&typeof y[1]==='number'), a=r[r.length-2], b=r[r.length-1], ok=a&&b, d=ok?b[1]-a[1]:0;
    add('Fed 停止升息','最近一次利率決議沒有升息',!ok?'na':d>0?'bad':'good',!ok?'還沒抓到利率決議':`${String(b[0])} ${d>0?'升息':d<0?'降息':'利率不變'}，${b[1].toFixed(2)}%`); }
  return out;
}
const LIGHT={good:'綠燈',warn:'黃燈',bad:'紅燈',na:'沒資料'};

// ─── 空頭加碼階梯：從一年高點跌 20% 以上才啟動 ─────────────
function ladderGet(){
  const m=mktTempData||{}, P=planGet(), base=P.peak||m.peak; if(!(m.taiex>0)||!(base>0)) return null;
  const top=Math.max(base,m.taiex), drop=(m.taiex/top-1)*100, lights=lightsGet(), all=lights.every(x=>x.tone==='good');
  const steps=[P.drop1,P.drop2].map((d,i)=>{ const at=top*(1-d/100); return {cond:`從高點回檔 ${d}%`,at,away:(at/m.taiex-1)*100,hit:m.taiex<=at,used:P.used[i]}; });
  steps.push({cond:'三個燈號都是綠燈，剩下的一起投入',at:null,away:null,hit:all,used:P.used[2]});
  return {top,topDate:P.peak||m.taiex>=base?'':m.peakDate||'',drop,bear:drop<=-20,steps,lights,all};
}
const ladderText=(L,K)=>`加權指數離高點 ${sgn(L.drop,1,'%')}。剩 ${K.left} 檔，每檔 ${nt(K.per)}：${L.steps.filter(s=>!s.used).map(s=>s.at?s.hit?`${Math.round(s.at).toLocaleString()} 已到`:`跌到 ${Math.round(s.at).toLocaleString()}`:'三個燈號都轉綠').join('、')}`;
function ladderUse(i,on){ const a=document.activeElement; if(a&&a.blur) a.blur(); const u=planGet().used; u[i]=!!on; planSave({used:u}); pfRecompute(); }
function ladderHTML(A){
  const L=ladderGet(); if(!L) return `<h2 class="h">空頭加碼階梯</h2><p class="c-mute mt-2">${ADV.loading?'讀取中':'抓不到加權指數，請稍後重新讀取。'}</p>`;
  const K=L.bear?A.ladder:null, n=t=>L.lights.filter(x=>x.tone===t).length, cnt=[['good','綠'],['warn','黃'],['bad','紅'],['na','沒資料']].filter(([t])=>n(t)).map(([t,l])=>`${n(t)} ${l}`).join('　');
  return `<h2 class="h">空頭加碼階梯 ${srcBadge('framework')}</h2>
    <p class="mt-1">加權指數離${L.topDate?` ${esc(fmtDate(L.topDate))} 的`:''}高點 ${Math.round(L.top).toLocaleString()} <b>${sgn(L.drop,1,'%')}</b>。${!L.bear?'跌幅還沒到 20%，階梯不啟動，可動用現金照目標比例投入。':K?`扣掉預備金、補滿防禦倉之後，剩下的 <b>${nt(K.pool)}</b> 分檔投入，沒觸發的先留著。已經買的，記得在下面勾選。`:A.missing.length?'等報價到齊再算金額。':'扣掉預備金、補防禦倉之後，沒有多的現金可以分檔。'}</p>
    <table class="tbl mt-2 lad"><thead><tr><th>檔位與條件</th><th class="n">點位</th><th class="n">還要再跌</th>${K?'<th class="n">金額</th>':''}<th class="n">已投入</th></tr></thead><tbody>${L.steps.map((s,i)=>`<tr><td><b>第 ${i+1} 檔${s.hit&&!s.used&&L.bear?' <span class="tag t-good">已觸發</span>':''}</b><small>${s.cond}</small></td><td class="n">${s.at?Math.round(s.at).toLocaleString():'—'}</td><td class="n">${s.away==null?'—':s.hit?'已到':Math.abs(s.away).toFixed(1)+'%'}</td>${K?`<td class="n">${s.used?'—':i===2&&s.hit?nt(K.pool):nt(K.per)}</td>`:''}<td class="n"><input type="checkbox" ${s.used?'checked':''} onchange="ladderUse(${i},this.checked)" aria-label="第 ${i+1} 檔已投入"></td></tr>`).join('')}</tbody></table>
    <h3 class="h mt-4">三燈號 <span class="src">${cnt}</span></h3><ul class="adv-t">${L.lights.map(x=>`<li>${dot(x.tone)}<div><b>${x.name}：${LIGHT[x.tone]}</b><p>${esc(x.now)}。<span class="c-mute">轉綠條件：${esc(x.cond)}。</span></p></div></li>`).join('')}</ul>`;
}

// ─── 我的計畫：門檻設定（收合在資產顧問的表單裡）───────────
function planEdit(k,v){ if(planSet(k,v)) pfRecompute(); }
function planTar(){
  const t=Object.fromEntries(LAYERS.map(k=>[k,Math.round(+document.getElementById('pt_'+k).value||0)])), s=LAYERS.reduce((a,k)=>a+t[k],0), e=document.getElementById('ptMsg');
  if(s!==100||LAYERS.some(k=>t[k]<0)){ e.textContent=`四層合計要 100%，現在是 ${s}%，還沒套用。`; e.className='c-warn'; return; }
  planSave({tar:t}); uiSave({risk:'own'}); e.textContent='已套用自訂比例。'; e.className='c-flat'; pfRecompute();
}
function planHTML(){
  const P=planGet(), raw=lsGet(PLAN_KEY,{}), w=tarGet(), f=(k,l,step,ph)=>`<label class="row-in"><span>${l}</span><input class="fld" type="number" step="${step}" value="${typeof raw[k]==='number'?raw[k]:''}" placeholder="${ph??P[k]}" onchange="planEdit('${k}',this.value)"></label>`;
  return `<div class="plan-g"><div><h3 class="h">目標比例 <span class="src">占投資金額，合計 100%</span></h3>${LAYERS.map(k=>`<label class="row-in"><span>${ALLOC_NAME[k]}</span><input class="fld" type="number" min="0" max="100" step="1" id="pt_${k}" value="${w[k]}" onchange="planTar()"></label>`).join('')}<p id="ptMsg" class="c-mute" role="status">現金與預備金另外算，不占比例。</p></div>
    <div><h3 class="h">階梯與穿透 <span class="src">留空用預設</span></h3>${f('drop1','第 1 檔，回檔 %',1)}${f('drop2','第 2 檔，回檔 %',1)}${f('peak','加權指數高點',1,'一年內最高')}${f('w0050','0050 裡的台積電，%',.1)}</div>
    <div><h3 class="h">三燈號門檻 <span class="src">留空自動算</span></h3>${f('fxGreen','台幣轉綠，低於',.01,'20 日均價')}${f('fxRed','台幣紅燈，高於',.01,'20 日最高')}${f('sox','費半守住',1,'60 日低點')}</div></div>`;
}

// ─── 目標金額：現有資產 + 每月投入 + 固定報酬，要多久 ───────
// 每月月初投入，月報酬是年化除以 12，和定期定額試算同一個算法；80 年內到不了回傳 null
const goalGrow=(now,monthly,rate,n)=>{ const r=rate/1200; return r?now*Math.pow(1+r,n)+monthly*(Math.pow(1+r,n)-1)/r*(1+r):now+monthly*n; };
function goalMonths(now,monthly,rate,goal){ for(let i=0;i<=960;i++) if(goalGrow(now,monthly,rate,i)>=goal) return i; return null; }
const ymText=n=>n<=0?'已經達到':`${n>=12?`${Math.floor(n/12)} 年`:''}${n%12?`${n>=12?' ':''}${n%12} 個月`:''}`;
const ymAfter=n=>{ const d=new Date(); d.setDate(1); d.setMonth(d.getMonth()+n); return `${d.getFullYear()} 年 ${d.getMonth()+1} 月`; };
// 現有資產：先用最近一次淨資產紀錄，沒有就用持股加現金
function assetsNow(){ const s=nwSort(getNWData()).filter(x=>nwAssets(x)>0).pop(); if(s) return {v:Math.round(nwNetWorth(s)),src:`${s.ym} 的淨資產紀錄`}; const c=pfCompute(); return c.gross>0?{v:Math.round(c.gross),src:pfMissing(c).length?'持股加現金，還有報價沒到齊':'持股加現金'}:{v:0,src:''}; }
// 淨資產頁的一句話進度
function goalLine(now){
  const P=planGet(), go=`<button class="link" onclick="setMode('calc');calcPick('goal')">${P.goal?'看試算':'設定目標金額'}</button>`; if(!P.goal||!(now>0)) return P.goal?'':`<p class="c-mute">還沒設定目標金額。${go}</p>`;
  const n=goalMonths(now,P.monthly||0,P.rate,P.goal); return `<p>目標 ${wan(P.goal)}，已完成 <b>${Math.min(100,now/P.goal*100).toFixed(1)}%</b>${now<P.goal?`，還差 ${wan(P.goal-now)}。${n==null?'照目前的設定 80 年內到不了':`每月投入 ${wan(P.monthly||0)}、年化 ${P.rate}% 的話，大約要 ${ymText(n)}，${ymAfter(n)}`}`:''}。${go}</p>`;
}
